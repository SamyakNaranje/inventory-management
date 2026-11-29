package com.inventory;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.transaction.annotation.Transactional;
import static org.junit.jupiter.api.Assertions.*;
@SpringBootTest
@Transactional
class DatabaseSchemaTest {
 @Autowired JdbcTemplate db;
 @Test void migrationsExist(){
  assertEquals(3, db.queryForObject("select count(*) from flyway_schema_history where success and version in ('1','2','3')",Integer.class));
 }
 @Test void negativeStockRejected(){
  Long b=db.queryForObject("insert into businesses(name) values (?) returning id",Long.class,"Test business");
  Long w=db.queryForObject("insert into warehouses(business_id,name) values (?,?) returning id",Long.class,b,"Test warehouse");
  Long p=db.queryForObject("insert into products(business_id,sku,name,mrp,selling_price,purchase_price) values (?,?,?,?,?,?) returning id",Long.class,b,"TEST","Test",100,90,50);
  assertThrows(DataIntegrityViolationException.class,()->db.update("insert into stock_balances(business_id,warehouse_id,product_id,quantity) values (?,?,?,?)",b,w,p,-1));
 }
}
