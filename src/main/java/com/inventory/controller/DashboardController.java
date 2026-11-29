package com.inventory.controller;
import com.inventory.security.BusinessAccess;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import java.util.*;
@RestController
@RequestMapping("/api/v1/businesses/{businessId}/dashboard")
public class DashboardController {
 private final JdbcTemplate db;
 private final BusinessAccess access;
 public DashboardController(JdbcTemplate db,BusinessAccess access){this.db=db;this.access=access;}
 @GetMapping public Map<String,Object> dashboard(@PathVariable long businessId,Authentication auth){
  String role=access.require(auth,businessId,false);
  Map<String,Object> result=new LinkedHashMap<>();
  result.put("role",role);
  result.put("todaySales",db.queryForObject("select coalesce(sum(total),0) from documents where business_id=? and kind='SALE' and status='POSTED' and (created_at at time zone 'Asia/Kolkata')::date=(now() at time zone 'Asia/Kolkata')::date",java.math.BigDecimal.class,businessId));
  if(role.equals("ADMIN")){
   result.put("todayPurchases",db.queryForObject("select coalesce(sum(total),0) from documents where business_id=? and kind='PURCHASE' and status='POSTED' and (created_at at time zone 'Asia/Kolkata')::date=(now() at time zone 'Asia/Kolkata')::date",java.math.BigDecimal.class,businessId));
   result.put("stockValue",db.queryForObject("select coalesce(sum(s.quantity*p.purchase_price),0) from stock_balances s join products p on p.id=s.product_id and p.business_id=s.business_id where s.business_id=?",java.math.BigDecimal.class,businessId));
   result.put("lowStock",db.queryForList("select p.id,p.name,coalesce(sum(s.quantity),0) as quantity,p.reorder_level from products p left join stock_balances s on s.product_id=p.id and s.business_id=p.business_id where p.business_id=? and p.active group by p.id,p.name,p.reorder_level having coalesce(sum(s.quantity),0)<=p.reorder_level order by p.id limit 50",businessId));
   result.put("dailySales",db.queryForList("select (created_at at time zone 'Asia/Kolkata')::date as day,sum(total) as total from documents where business_id=? and kind='SALE' and status='POSTED' and (created_at at time zone 'Asia/Kolkata')::date >= (now() at time zone 'Asia/Kolkata')::date-29 group by 1 order by 1",businessId));
   result.put("recentSales",db.queryForList("select number,total,created_at from documents where business_id=? and kind='SALE' and status='POSTED' order by created_at desc,id desc limit 10",businessId));
  }
  return result;
 }
}
