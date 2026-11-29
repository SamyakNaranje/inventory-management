package com.inventory.controller;
import com.inventory.security.BusinessAccess;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.dao.DataIntegrityViolationException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.*;
@RestController
@RequestMapping("/api/v1/businesses/{businessId}")
public class CatalogController {
 private final JdbcTemplate db;
 private final BusinessAccess access;
 public CatalogController(JdbcTemplate db,BusinessAccess access){this.db=db;this.access=access;}
 public record Category(@NotBlank @Size(max=120) String name){}
 public record Product(Long categoryId,@NotBlank @Size(max=80) String sku,@Size(max=80) String barcode,@NotBlank @Size(max=200) String name,@NotBlank @Size(max=30) String unit,@NotNull @PositiveOrZero @Digits(integer=12,fraction=2) BigDecimal mrp,@NotNull @PositiveOrZero @Digits(integer=12,fraction=2) BigDecimal sellingPrice,@NotNull @PositiveOrZero @Digits(integer=12,fraction=2) BigDecimal purchasePrice,@Size(max=12) String hsn,@NotNull @DecimalMin("0") @DecimalMax("100") @Digits(integer=3,fraction=2) BigDecimal taxRate,@NotNull @PositiveOrZero @Digits(integer=11,fraction=3) BigDecimal reorderLevel){}
 @GetMapping("/categories") public List<Map<String,Object>> categories(@PathVariable long businessId,Authentication auth){access.require(auth,businessId,false);return db.queryForList("select id,name from categories where business_id=? order by name",businessId);}
 @PostMapping("/categories") @ResponseStatus(HttpStatus.CREATED) public Map<String,Long> category(@PathVariable long businessId,Authentication auth,@Valid @RequestBody Category c){access.require(auth,businessId,true);return Map.of("id",db.queryForObject("insert into categories(business_id,name) values (?,?) returning id",Long.class,businessId,c.name().trim()));}
 @PutMapping("/categories/{id}") public void rename(@PathVariable long businessId,@PathVariable long id,Authentication auth,@Valid @RequestBody Category c){access.require(auth,businessId,true);found(db.update("update categories set name=? where business_id=? and id=?",c.name().trim(),businessId,id));}
 @GetMapping("/products") public List<Map<String,Object>> products(@PathVariable long businessId,Authentication auth,@RequestParam(defaultValue="") String q,@RequestParam(required=false) Long categoryId,@RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="25") int size){
 String role=access.require(auth,businessId,false);
 if(page<0||size<1||size>100||q.length()>200)throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Invalid search or pagination");
 String columns="id,category_id,sku,barcode,name,unit,mrp,selling_price,hsn,tax_rate,active"+(role.equals("ADMIN")?",purchase_price,reorder_level":"");
 String sql="select "+columns+" from products where business_id=? and active and (strpos(lower(name),lower(?))>0 or strpos(lower(sku),lower(?))>0 or strpos(lower(coalesce(barcode,'')),lower(?))>0)";
 List<Object> args=new ArrayList<>(List.of(businessId,q,q,q));
 if(categoryId!=null){sql+=" and category_id=?";args.add(categoryId);}
 args.add(size);args.add((long)page*size);
 return db.queryForList(sql+" order by id limit ? offset ?",args.toArray());
 }
 private void validate(Product p){if(p.sellingPrice().compareTo(p.mrp())>0)throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Selling price cannot exceed MRP");}
 private String barcode(Product p){return p.barcode()==null||p.barcode().isBlank()?null:p.barcode().trim();}
 private void found(int n){if(n==0)throw new ResponseStatusException(HttpStatus.NOT_FOUND,"Record not found");}
 @PostMapping("/products") @ResponseStatus(HttpStatus.CREATED) @Transactional public Map<String,Long> create(@PathVariable long businessId,Authentication auth,@Valid @RequestBody Product p){
 access.require(auth,businessId,true);validate(p);
 Long id=db.queryForObject("insert into products(business_id,category_id,sku,barcode,name,unit,mrp,selling_price,purchase_price,hsn,tax_rate,reorder_level) values (?,?,?,?,?,?,?,?,?,?,?,?) returning id",Long.class,businessId,p.categoryId(),p.sku().trim(),barcode(p),p.name().trim(),p.unit(),p.mrp(),p.sellingPrice(),p.purchasePrice(),p.hsn(),p.taxRate(),p.reorderLevel());
 history(id,p);return Map.of("id",id);}
 @PutMapping("/products/{id}") @Transactional public void update(@PathVariable long businessId,@PathVariable long id,Authentication auth,@Valid @RequestBody Product p){
 access.require(auth,businessId,true);validate(p);
 found(db.update("update products set category_id=?,sku=?,barcode=?,name=?,unit=?,mrp=?,selling_price=?,purchase_price=?,hsn=?,tax_rate=?,reorder_level=? where business_id=? and id=?",p.categoryId(),p.sku().trim(),barcode(p),p.name().trim(),p.unit(),p.mrp(),p.sellingPrice(),p.purchasePrice(),p.hsn(),p.taxRate(),p.reorderLevel(),businessId,id));history(id,p);}
 private void history(long id,Product p){db.update("insert into price_history(product_id,mrp,selling_price,purchase_price) values (?,?,?,?)",id,p.mrp(),p.sellingPrice(),p.purchasePrice());}
 @DeleteMapping("/products/{id}") @ResponseStatus(HttpStatus.NO_CONTENT) public void deactivate(@PathVariable long businessId,@PathVariable long id,Authentication auth){access.require(auth,businessId,true);found(db.update("update products set active=false where business_id=? and id=?",businessId,id));}
 @ExceptionHandler(DataIntegrityViolationException.class) @ResponseStatus(HttpStatus.CONFLICT) public Map<String,String> conflict(){return Map.of("message","Duplicate SKU, barcode or category name, or invalid category reference");}
}
