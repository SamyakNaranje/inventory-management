package com.inventory.service;
import org.springframework.stereotype.Service;
import java.util.Map;
@Service
public class StatusService {
 public Map<String,String> status(){return Map.of("status","UP","application","inventory-management");}
}