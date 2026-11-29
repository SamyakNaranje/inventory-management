package com.inventory.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class WorkspaceDevicesTest {
    @TempDir Path input;

    @Test
    void recognizesScannerNamesAndIgnoresOrdinaryKeyboards() throws IOException {
        addInput("event0", "USB Keyboard");
        addInput("event1", "USB Barcode Scanner");
        addInput("event2", "USB Barcode Scanner");
        addInput("event3", "Bluetooth POS Scanner");
        assertEquals(List.of("Bluetooth POS Scanner", "USB Barcode Scanner"), WorkspaceDevices.scannerNames(input));
        Files.delete(input.resolve("event1/device/name"));
        Files.delete(input.resolve("event2/device/name"));
        assertEquals(List.of("Bluetooth POS Scanner"), WorkspaceDevices.scannerNames(input));
    }

    private void addInput(String event, String name) throws IOException {
        Path device = Files.createDirectories(input.resolve(event).resolve("device"));
        Files.writeString(device.resolve("name"), name + "\n");
    }
}
