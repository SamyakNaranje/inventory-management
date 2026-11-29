package com.inventory;
import com.inventory.security.BusinessAccess;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.access.AccessDeniedException;
import java.util.List;
import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;
class BusinessAccessTest {
 @Test void cashierCannotAdminOrAccessOtherBusiness(){
  JdbcTemplate db=mock(JdbcTemplate.class);
  String sql="select m.role from memberships m join app_users u on u.id=m.user_id where u.username=? and u.active=true and m.business_id=?";
  when(db.queryForList(sql,String.class,"cashier",1L)).thenReturn(List.of("CASHIER"));
  when(db.queryForList(sql,String.class,"cashier",2L)).thenReturn(List.of());
  var auth=new UsernamePasswordAuthenticationToken("cashier","",List.of());
  var access=new BusinessAccess(db);
  assertEquals("CASHIER",access.require(auth,1,false));
  assertThrows(AccessDeniedException.class,()->access.require(auth,1,true));
  assertThrows(AccessDeniedException.class,()->access.require(auth,2,false));
 }
}
