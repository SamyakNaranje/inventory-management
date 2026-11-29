package com.inventory.security;
import org.springframework.context.annotation.*;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.core.userdetails.*;
import org.springframework.jdbc.core.JdbcTemplate;
@Configuration
public class SecurityConfig {
 @Bean PasswordEncoder passwordEncoder(){return new BCryptPasswordEncoder(12);}
 @Bean UserDetailsService users(JdbcTemplate db){
  return username -> {
   var rows=db.query("select id,username,password_hash,active from app_users where username=?", (rs,n)->new Object[]{rs.getLong("id"),rs.getString("username"),rs.getString("password_hash"),rs.getBoolean("active")},username);
   if(rows.isEmpty())throw new UsernameNotFoundException("Invalid credentials");
   var u=rows.getFirst();
   var roles=db.queryForList("select distinct role from memberships where user_id=?",String.class,u[0]);
   if(roles.isEmpty())throw new UsernameNotFoundException("Invalid credentials");
   return User.withUsername((String)u[1]).password((String)u[2]).disabled(!(Boolean)u[3]).roles(roles.toArray(String[]::new)).build();
  };
 }
 @Bean SecurityFilterChain security(HttpSecurity http)throws Exception{
  return http.authorizeHttpRequests(a->a.requestMatchers("/login","/css/**","/js/**","/api/status","/api/v1/status","/actuator/health").permitAll().anyRequest().authenticated())
   .exceptionHandling(e->e.defaultAuthenticationEntryPointFor(new org.springframework.security.web.authentication.HttpStatusEntryPoint(org.springframework.http.HttpStatus.UNAUTHORIZED),new org.springframework.security.web.util.matcher.AntPathRequestMatcher("/api/**")))
   .formLogin(f->f.loginPage("/login").defaultSuccessUrl("/",true).permitAll())
   .logout(l->l.logoutSuccessUrl("/login?logout").invalidateHttpSession(true).deleteCookies("JSESSIONID"))
   .sessionManagement(s->s.sessionFixation(f->f.changeSessionId())).build();
 }
}
