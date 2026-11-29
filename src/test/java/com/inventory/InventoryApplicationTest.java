package com.inventory;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
@SpringBootTest
@AutoConfigureMockMvc
class InventoryApplicationTest {
 @Autowired MockMvc mvc;
 @Test void status() throws Exception {mvc.perform(get("/api/status")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));}
 @Test void versionedStatus() throws Exception {mvc.perform(get("/api/v1/status")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));}
 @Test void home() throws Exception {mvc.perform(get("/")).andExpect(status().isOk()).andExpect(view().name("index"));}
}
