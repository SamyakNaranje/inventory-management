package com.inventory;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
@SpringBootTest @AutoConfigureMockMvc
class InventoryApplicationTest {
 @Autowired MockMvc mvc;
 @Test void legacyStatus() throws Exception {mvc.perform(get("/api/status")).andExpect(status().isOk());}
 @Test void versionedStatus() throws Exception {mvc.perform(get("/api/v1/status")).andExpect(status().isOk());}
 @Test void anonymousRedirect() throws Exception {mvc.perform(get("/").accept(MediaType.TEXT_HTML)).andExpect(status().is3xxRedirection());}
 @Test @WithMockUser void home() throws Exception {mvc.perform(get("/")).andExpect(status().isOk()).andExpect(view().name("index"));}
 @Test void login() throws Exception {mvc.perform(get("/login")).andExpect(status().isOk());}

 @Test @WithMockUser void billingWorkspace() throws Exception {
  mvc.perform(get("/vm/workspace")).andExpect(status().isOk()).andExpect(forwardedUrl("/vm/index.html"));
 }

 @Test @WithMockUser void deviceDiscoveryIsLimitedToTheHost() throws Exception {
  mvc.perform(get("/api/v1/workspace/devices")).andExpect(status().isOk())
    .andExpect(jsonPath("$.printers").isArray()).andExpect(jsonPath("$.scanners").isArray());
  mvc.perform(get("/api/v1/workspace/devices").with(request -> {
   request.setRemoteAddr("192.0.2.45");
   return request;
  })).andExpect(status().isForbidden());
 }

 @Test @WithMockUser void billingQuote() throws Exception {
  mvc.perform(post("/vm/quote").with(csrf()).param("mode", "local")
    .contentType(MediaType.APPLICATION_JSON)
    .content("[{\"price\":105,\"qty\":1000,\"discount\":0,\"tax\":1000}]"))
    .andExpect(status().isOk())
    .andExpect(jsonPath("$.amounts.total").value(116))
    .andExpect(jsonPath("$.gst.cgst").value(5))
    .andExpect(jsonPath("$.gst.sgst").value(6));
 }
}
