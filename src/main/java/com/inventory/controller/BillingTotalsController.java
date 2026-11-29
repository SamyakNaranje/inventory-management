package com.inventory.controller;

import com.inventory.service.BillingTotals;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

@RestController
public class BillingTotalsController {
    @GetMapping("/vm/csrf")
    public Map<String, String> csrf(CsrfToken token) {
        return Map.of("header", token.getHeaderName(), "value", token.getToken());
    }

    @PostMapping("/vm/quote")
    public BillingTotals.Quote quote(@RequestBody List<BillingTotals.Line> lines, @RequestParam String mode) {
        try {
            return BillingTotals.quote(lines, mode);
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, exception.getMessage(), exception);
        }
    }

    @PostMapping("/vm/totals")
    public BillingTotals.Amounts totals(@RequestBody List<BillingTotals.Line> lines) {
        try {
            return BillingTotals.calculate(lines);
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, exception.getMessage(), exception);
        }
    }
}
