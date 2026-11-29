package com.inventory;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

import java.util.Locale;
import java.util.UUID;

import static org.hamcrest.Matchers.matchesPattern;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class WorkspaceBillsTest {
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper mapper;

    @Test
    @WithMockUser(username = "archive-cashier", roles = "CASHIER")
    void postsOnceAndFindsTheImmutableBillWithinTheBusiness() throws Exception {
        long business = db.queryForObject("insert into businesses(name) values ('Test bills') returning id", Long.class);
        long other = db.queryForObject("insert into businesses(name) values ('Other bills') returning id", Long.class);
        long user = db.queryForObject("""
            insert into app_users(username, password_hash) values ('archive-cashier', 'test-hash') returning id
            """, Long.class);
        db.update("insert into memberships(business_id, user_id, role) values (?, ?, 'CASHIER')", business, user);

        String url = "/api/v1/businesses/" + business + "/workspace-bills";
        String draft = """
            {
              "id": "%s", "type": "sale", "date": "2026-11-29", "gstMode": "local",
              "partyName": "Test customer", "paid": 11800, "method": "Cash",
              "business": {"address": "Test address"},
              "lines": [{"name": "Product", "qty": 1000, "mrp": 15000, "price": 10000, "discount": 0, "tax": 1800}]
            }
            """.formatted(UUID.randomUUID());
        byte[] created = mvc.perform(post(url).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.number", matchesPattern("VM-INV-[0-9]{5,}")))
                .andExpect(jsonPath("$.amounts.total").value(11800))
                .andExpect(jsonPath("$.gst.cgst").value(900))
                .andReturn().getResponse().getContentAsByteArray();
        String number = mapper.readTree(created).get("number").asText();

        mvc.perform(post(url).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk()).andExpect(jsonPath("$.number").value(number));
        assertEquals(1, db.queryForObject("select count(*) from workspace_bills where business_id=?", Integer.class, business));
        mvc.perform(post(url).with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(draft.replace("Test customer", "Changed customer")))
                .andExpect(status().isConflict());
        mvc.perform(get(url + "/" + number.toLowerCase(Locale.ROOT)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.draft.partyName").value("Test customer"))
                .andExpect(jsonPath("$.draft.lines[0].name").value("Product"));
        mvc.perform(get(url + "/VM-INV-999999999999"))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/businesses/" + other + "/workspace-bills/" + number))
                .andExpect(status().isForbidden());
    }
}
