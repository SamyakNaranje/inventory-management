package com.inventory;

import com.inventory.service.BillingTotals;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class BillingTotalsTest {
    private final List<BillingTotals.Line> lines = List.of(new BillingTotals.Line(105, 1000, 0, 1000));

    @Test
    void localSplitKeepsEveryPaise() {
        var quote = BillingTotals.quote(lines, "local");
        assertEquals(116, quote.amounts().total());
        assertEquals(new BillingTotals.Gst("local", 5, 6, 0, 0), quote.gst());
    }

    @Test
    void interstateAndUnclassifiedTaxRemainSeparate() {
        assertEquals(new BillingTotals.Gst("interstate", 0, 0, 11, 0), BillingTotals.quote(lines, "interstate").gst());
        assertEquals(new BillingTotals.Gst("unclassified", 0, 0, 0, 11), BillingTotals.quote(lines, "unclassified").gst());
        assertThrows(IllegalArgumentException.class, () -> BillingTotals.quote(lines, "auto"));
    }
}
