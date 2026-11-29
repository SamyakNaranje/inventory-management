package com.inventory.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@Service
public class WorkspaceBills {
    private record Stored(String number, JsonNode snapshot) {}

    public record Business(@Size(max = 15) String gstin, @Size(max = 1000) String address,
                           @Size(max = 80) String phone) {}

    public record Line(@NotBlank @Size(max = 200) String name, @Size(max = 12) String hsn,
                       @Size(max = 80) String unit, @Min(0) @Max(1_000_000_000) long mrp,
                       @Min(0) @Max(1_000_000_000) long price, @Min(1) @Max(100_000_000) long qty,
                       @Min(0) @Max(10_000) long discount, @Min(0) @Max(10_000) long tax,
                       @Size(max = 1_000) List<@Size(max = 80) String> serialNumbers) {}

    public record Draft(@NotNull UUID id, @NotBlank String type, @NotNull LocalDate date,
                        @Pattern(regexp = "local|interstate|unclassified") @NotNull String gstMode,
                        @Size(max = 200) String partyName, @Size(max = 15) String partyGstin,
                        @Size(max = 1000) String partyAddress, @Min(0) long paid, @Size(max = 30) String method,
                        @Valid @NotNull Business business, @Size(min = 1, max = 1_000)
                        @NotNull List<@NotNull @Valid Line> lines) {}

    public record Bill(String number, Draft draft, BillingTotals.Amounts amounts, BillingTotals.Gst gst) {}
    private record Snapshot(Draft draft, BillingTotals.Amounts amounts, BillingTotals.Gst gst) {}

    private final JdbcTemplate db;
    private final ObjectMapper mapper;

    public WorkspaceBills(JdbcTemplate db, ObjectMapper mapper) {
        this.db = db;
        this.mapper = mapper;
    }

    public Bill save(long businessId, Draft draft) {
        String series = switch (draft.type()) {
            case "sale" -> "INV";
            case "purchase" -> "PUR";
            case "saleReturn" -> "SR";
            case "purchaseReturn" -> "PR";
            case "quotation" -> "QUO";
            case "order" -> "PO";
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown bill type.");
        };
        BillingTotals.Quote quote;
        try {
            quote = BillingTotals.quote(draft.lines().stream()
                    .map(line -> new BillingTotals.Line(line.price(), line.qty(), line.discount(), line.tax()))
                    .toList(), draft.gstMode());
        } catch (IllegalArgumentException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, ex.getMessage(), ex);
        }
        if (quote.amounts().total() > 9_007_199_254_740_991L || quote.amounts().discount() > 9_007_199_254_740_991L) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Bill total is outside the supported range.");
        }
        if (draft.paid() > quote.amounts().total() ||
                (!List.of("INV", "PUR").contains(series) && draft.paid() != 0)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid payment amount.");
        }
        JsonNode snapshot = mapper.valueToTree(new Snapshot(draft, quote.amounts(), quote.gst()));
        String json = snapshot.toString();
        if (json.length() > 512 * 1024) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "This bill is too large.");
        }
        var inserted = db.query("""
            insert into workspace_bills (business_id, client_id, series, snapshot)
            values (?, ?, ?, ?::jsonb) on conflict (business_id, client_id) do nothing
            returning number, snapshot
            """, this::read, businessId, draft.id(), series, json);
        Stored stored = inserted.isEmpty()
                ? db.queryForObject("select number, snapshot from workspace_bills where business_id=? and client_id=?",
                        this::read, businessId, draft.id())
                : inserted.getFirst();
        if (stored == null) throw new IllegalStateException("Bill insert returned no record.");
        Bill saved = bill(stored);
        if (!saved.draft().equals(draft)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This checkout has already saved a different bill.");
        }
        return saved;
    }

    public Bill find(long businessId, String number) {
        return db.query("select number, snapshot from workspace_bills where business_id=? and number=?",
                this::read, businessId, number).stream().findFirst().map(this::bill)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Bill not found."));
    }

    private Stored read(ResultSet rows, int index) throws SQLException {
        try {
            return new Stored(rows.getString("number"), mapper.readTree(rows.getString("snapshot")));
        } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new SQLException("Invalid stored bill", error);
        }
    }

    private Bill bill(Stored stored) {
        try {
            Snapshot snapshot = mapper.treeToValue(stored.snapshot(), Snapshot.class);
            return new Bill(stored.number(), snapshot.draft(), snapshot.amounts(), snapshot.gst());
        } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new IllegalStateException("Invalid stored bill", error);
        }
    }
}
