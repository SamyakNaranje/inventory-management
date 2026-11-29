package com.inventory.security;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.security.access.AccessDeniedException;
@Service
public class BusinessAccess {
 private final JdbcTemplate db;
 public BusinessAccess(JdbcTemplate db){this.db=db;}
 public String require(Authentication auth,long businessId,boolean adminOnly){
  if(auth==null || !auth.isAuthenticated())throw new AccessDeniedException("Access denied");
  var roles=db.queryForList("select m.role from memberships m join app_users u on u.id=m.user_id where u.username=? and u.active=true and m.business_id=?",String.class,auth.getName(),businessId);
  if(roles.isEmpty() || (adminOnly && !roles.contains("ADMIN")))throw new AccessDeniedException("Access denied");
  return roles.getFirst();
 }
}
