"use strict";
const tabs=[...document.querySelectorAll("[data-page]")];
const panels=[...document.querySelectorAll("[data-panel]")];
const notice=document.getElementById("notice");
function navigate(name){if(!tabs.some(t=>t.dataset.page===name))return;tabs.forEach(t=>{if(t.dataset.page===name)t.setAttribute("aria-current","page");else t.removeAttribute("aria-current");});panels.forEach(p=>p.hidden=p.dataset.panel!==name);document.getElementById("heading").textContent=name;notice.hidden=true;}
tabs.forEach(t=>t.addEventListener("click",()=>navigate(t.dataset.page)));
document.querySelectorAll("[data-go]").forEach(t=>t.addEventListener("click",()=>navigate(t.dataset.go)));
document.querySelectorAll("[data-unavailable]").forEach(t=>t.addEventListener("click",()=>{notice.textContent="This operation is not implemented yet. No data was saved.";notice.hidden=false;}));

const businessSelect=document.getElementById("business-select");
const dashboardStatus=document.getElementById("dashboard-status");
const metricCards=[...document.querySelectorAll(".metrics article")];
let requestVersion=0;
function clearDashboard(){metricCards.forEach(c=>{c.querySelector("strong").textContent="—";c.querySelector("small").textContent="Unavailable";});document.getElementById("dashboard-details").hidden=true;["low-stock","daily-sales","recent-sales"].forEach(id=>document.getElementById(id).replaceChildren());}
function listRows(id,rows,format){const list=document.getElementById(id);list.replaceChildren();for(const row of rows){const li=document.createElement("li");li.textContent=format(row);list.append(li);}}
const money=n=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(n);
async function loadDashboard(){const version=++requestVersion;clearDashboard();if(!businessSelect.value)return;dashboardStatus.textContent="Loading dashboard…";try{const response=await fetch("/api/v1/businesses/"+encodeURIComponent(businessSelect.value)+"/dashboard");if(!response.ok)throw Error("Dashboard unavailable");const d=await response.json();if(version!==requestVersion)return;[d.todaySales,d.todayPurchases,undefined,d.stockValue].forEach((v,i)=>{if(v!==undefined){metricCards[i].querySelector("strong").textContent=money(v);metricCards[i].querySelector("small").textContent=i===3?"At current purchase price":"Today (IST)";}});if(d.role==="ADMIN"){document.getElementById("dashboard-details").hidden=false;listRows("low-stock",d.lowStock,r=>r.name+": "+r.quantity);listRows("daily-sales",d.dailySales,r=>r.day+": "+money(r.total));listRows("recent-sales",d.recentSales,r=>r.number+": "+money(r.total));}dashboardStatus.textContent="Dashboard loaded";}catch(e){if(version===requestVersion)dashboardStatus.textContent="Unable to load dashboard. Please sign in again or retry.";}}
businessSelect.addEventListener("change",loadDashboard);
(async()=>{try{const response=await fetch("/api/v1/dashboard/businesses");if(!response.ok)throw Error();for(const b of await response.json()){const option=document.createElement("option");option.value=b.id;option.textContent=b.name;businessSelect.append(option);}if(businessSelect.options.length>1){businessSelect.selectedIndex=1;await loadDashboard();}else dashboardStatus.textContent="No business membership available.";}catch(e){dashboardStatus.textContent="Unable to load businesses.";}})();
