package com.inventory.controller;
import com.inventory.security.BusinessAccess;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import java.util.Map;
@RestController
@RequestMapping("/api/v1/businesses/{businessId}/access")
public class BusinessAccessController {
 private final BusinessAccess access;
 public BusinessAccessController(BusinessAccess access){this.access=access;}
 @GetMapping public Map<String,Object> permissions(@PathVariable long businessId,Authentication auth){
  String role=access.require(auth,businessId,false);
  return Map.of("businessId",businessId,"role",role,"manageCatalog",role.equals("ADMIN"),"viewCosts",role.equals("ADMIN"),"createSale",true);
 }
 @GetMapping("/admin") public Map<String,String> admin(@PathVariable long businessId,Authentication auth){
  access.require(auth,businessId,true);
  return Map.of("role","ADMIN");
 }
}
