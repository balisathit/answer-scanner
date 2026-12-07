# สร้าง index.html (ไฟล์เดียว ย่อขนาดแล้ว) จาก src/ : python3 build.py  (ต้องมี Node.js สำหรับ terser)
import re, subprocess, json
core=open('src/core.js').read().replace('__TEMPLATE__',open('src/template.json').read()).replace("if (typeof module !== 'undefined') module.exports = OMR;","")
html=open('src/app.html').read()
m=re.search(r'<script>\n/\*CORE\*/\n</script>\n<script>\n(.*?)</script>',html,re.S)
app=m.group(1)
js=core+'\n'+app
open('.build.js','w').write(js)
mini=subprocess.run(['npx','-y','terser','.build.js','-c','-m'],capture_output=True,text=True,check=True).stdout
css=re.search(r'<style>(.*?)</style>',html,re.S).group(1)
cmin=re.sub(r'/\*.*?\*/','',css,flags=re.S);cmin=re.sub(r'\s*\n\s*','',cmin);cmin=re.sub(r'\s*([{};:,>])\s*',r'\1',cmin)
out=html.replace(css,cmin).replace(m.group(0),'<script>'+mini+'</script>')
out=re.sub(r'>\s*\n\s*<','><',out)
open('index.html','w').write(out)
print('index.html bytes',len(out.encode()))
