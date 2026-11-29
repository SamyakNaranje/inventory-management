package com.inventory.service;

import org.springframework.stereotype.Service;

import javax.print.PrintService;
import javax.print.PrintServiceLookup;
import javax.print.attribute.standard.PrinterIsAcceptingJobs;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

@Service
public class WorkspaceDevices {
    public record Printer(String name, boolean defaultPrinter, Boolean acceptingJobs) {}
    public record Detected(List<Printer> printers, List<String> scanners) {}

    public Detected detect() {
        PrintService defaultPrinter = PrintServiceLookup.lookupDefaultPrintService();
        List<Printer> printers = Arrays.stream(PrintServiceLookup.lookupPrintServices(null, null))
                .map(service -> {
                    PrinterIsAcceptingJobs status = service.getAttribute(PrinterIsAcceptingJobs.class);
                    return new Printer(service.getName(), service.equals(defaultPrinter),
                            status == null ? null : status.equals(PrinterIsAcceptingJobs.ACCEPTING_JOBS));
                })
                .sorted(Comparator.comparing(Printer::defaultPrinter).reversed().thenComparing(Printer::name))
                .toList();
        return new Detected(printers, scannerNames(Path.of("/sys/class/input")));
    }

    static List<String> scannerNames(Path inputDirectory) {
        if (!Files.isDirectory(inputDirectory)) return List.of();
        try (var inputs = Files.list(inputDirectory)) {
            return inputs.filter(path -> path.getFileName().toString().matches("event[0-9]+"))
                    .map(path -> readName(path.resolve("device/name")))
                    .filter(WorkspaceDevices::looksLikeBarcodeScanner)
                    .distinct().sorted().toList();
        } catch (IOException ignored) {
            return List.of();
        }
    }

    private static String readName(Path path) {
        try {
            return Files.readString(path).strip();
        } catch (IOException ignored) {
            return "";
        }
    }

    private static boolean looksLikeBarcodeScanner(String name) {
        String label = name.toLowerCase(Locale.ROOT);
        return label.contains("barcode") || label.contains("bar code") || label.contains("pos scanner");
    }
}
