package com.inventory.controller;

import com.inventory.security.BusinessAccess;
import com.inventory.service.WorkspaceBills;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.Locale;

@RestController
@RequestMapping("/api/v1/businesses/{businessId}/workspace-bills")
public class WorkspaceBillsController {
    private final BusinessAccess access;
    private final WorkspaceBills bills;

    public WorkspaceBillsController(BusinessAccess access, WorkspaceBills bills) {
        this.access = access;
        this.bills = bills;
    }

    @PostMapping
    public ResponseEntity<WorkspaceBills.Bill> save(Authentication auth, @PathVariable long businessId,
            @Valid @RequestBody WorkspaceBills.Draft draft) {
        access.require(auth, businessId, false);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(bills.save(businessId, draft));
    }

    @GetMapping("/{number}")
    public ResponseEntity<WorkspaceBills.Bill> find(Authentication auth, @PathVariable long businessId,
            @PathVariable String number) {
        access.require(auth, businessId, false);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(bills.find(businessId, number.trim().toUpperCase(Locale.ROOT)));
    }
}
