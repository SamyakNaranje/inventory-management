package com.inventory.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;

/** Amounts in paise, quantities in thousandths, and rates in basis points. */
public final class BillingTotals {
    private BillingTotals() {}

    public record Line(long price, long qty, long discount, long tax) {}
    public record Amounts(long net, long discount, long tax, long total) {}
    public record Gst(String mode, long cgst, long sgst, long igst, long unclassified) {}
    public record Quote(Amounts amounts, Gst gst) {}

    public static Quote quote(List<Line> lines, String mode) {
        Amounts amounts = calculate(lines);
        long tax = amounts.tax();
        Gst gst = switch (mode) {
            case "local" -> new Gst(mode, tax / 2, tax - tax / 2, 0, 0);
            case "interstate" -> new Gst(mode, 0, 0, tax, 0);
            case "unclassified" -> new Gst(mode, 0, 0, 0, tax);
            default -> throw new IllegalArgumentException("Invalid GST treatment.");
        };
        return new Quote(amounts, gst);
    }

    public static Amounts calculate(List<Line> lines) {
        if (lines == null || lines.isEmpty() || lines.size() > 1000) {
            throw new IllegalArgumentException("Enter between 1 and 1000 billing lines.");
        }
        long net = 0;
        long discount = 0;
        long tax = 0;
        for (Line line : lines) {
            if (line == null || line.price() < 0 || line.price() > 1_000_000_000L ||
                    line.qty() < 1 || line.qty() > 100_000_000L ||
                    line.discount() < 0 || line.discount() > 10_000 ||
                    line.tax() < 0 || line.tax() > 10_000) {
                throw new IllegalArgumentException("A billing line has an invalid quantity, price, discount, or tax.");
            }
            long gross = roundedProduct(line.price(), line.qty(), 3);
            long reduction = roundedProduct(gross, line.discount(), 4);
            long taxable = gross - reduction;
            net += taxable;
            discount += reduction;
            tax += roundedProduct(taxable, line.tax(), 4);
        }
        return new Amounts(net, discount, tax, net + tax);
    }

    private static long roundedProduct(long amount, long factor, int scale) {
        return BigDecimal.valueOf(amount).multiply(BigDecimal.valueOf(factor, scale))
                .setScale(0, RoundingMode.HALF_UP).longValueExact();
    }
}
