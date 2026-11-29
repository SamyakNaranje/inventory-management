package com.inventory.controller;

import com.inventory.service.WorkspaceDevices;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.net.InetAddress;
import java.net.UnknownHostException;

@RestController
public class WorkspaceDevicesController {
    private final WorkspaceDevices devices;

    public WorkspaceDevicesController(WorkspaceDevices devices) {
        this.devices = devices;
    }

    @GetMapping("/api/v1/workspace/devices")
    public ResponseEntity<WorkspaceDevices.Detected> detected(HttpServletRequest request) {
        if (!isLocal(request.getRemoteAddr())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Device discovery is available on the host computer.");
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(devices.detect());
    }

    private boolean isLocal(String address) {
        try {
            return address != null && InetAddress.getByName(address).isLoopbackAddress();
        } catch (UnknownHostException ignored) {
            return false;
        }
    }
}
