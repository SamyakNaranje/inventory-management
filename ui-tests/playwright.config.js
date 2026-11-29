const {defineConfig}=require('@playwright/test');
module.exports=defineConfig({use:{baseURL:'http://127.0.0.1:8080'},projects:[{name:'desktop',use:{viewport:{width:1280,height:800}}},{name:'mobile',use:{viewport:{width:390,height:844},isMobile:true,hasTouch:true}}]});
