"use strict";
const tabs=[...document.querySelectorAll("[data-page]")];
const panels=[...document.querySelectorAll("[data-panel]")];
const notice=document.getElementById("notice");
function navigate(name){if(!tabs.some(t=>t.dataset.page===name))return;tabs.forEach(t=>{if(t.dataset.page===name)t.setAttribute("aria-current","page");else t.removeAttribute("aria-current");});panels.forEach(p=>p.hidden=p.dataset.panel!==name);document.getElementById("heading").textContent=name;notice.hidden=true;}
tabs.forEach(t=>t.addEventListener("click",()=>navigate(t.dataset.page)));
document.querySelectorAll("[data-go]").forEach(t=>t.addEventListener("click",()=>navigate(t.dataset.go)));
document.querySelectorAll("[data-unavailable]").forEach(t=>t.addEventListener("click",()=>{notice.textContent="This operation is not implemented yet. No data was saved.";notice.hidden=false;}));
