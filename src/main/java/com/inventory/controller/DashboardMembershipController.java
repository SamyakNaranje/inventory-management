package com.inventory.controller;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import java.util.*;
@RestController
public class DashboardMembershipController {
 private final JdbcTemplate db;
 public DashboardMembershipController(JdbcTemplate db){this.db=db;}
 @GetMapping("/api/v1/dashboard/businesses") public List<Map<String,Object>> businesses(Authentication auth){
 return db.queryForList("select b.id,b.name,m.role from businesses b join memberships m on m.business_id=b.id join app_users u on u.id=m.user_id where u.username=? and u.active order by b.name,b.id",auth.getName());
 }
}
