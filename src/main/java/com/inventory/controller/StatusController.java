package com.inventory.controller;
import com.inventory.service.StatusService;
import org.springframework.web.bind.annotation.*;
import java.util.Map;
@RestController
@RequestMapping("/api")
public class StatusController {
 private final StatusService service;
 public StatusController(StatusService service){this.service=service;}
 @GetMapping("/status") public Map<String,String> status(){return service.status();}
}