-- Take the two functions from the packaged controller file. No FR5 bindings.
local f=assert(io.open("HMI/hmi/r37-host/dist/R37_AUTO.lua","rb"))
local s=f:read("*a")
f:close()
local function part(a,b)
  return s:sub(assert(s:find(a,1,true)),assert(s:find(b,1,true))-1)
end
local raw
local timer=assert(load(part("local function module3()","local function module4()").."return module3()",
  "clock","t",{type=type,select=select,math=math,AI3=103,ModbusSlaveReadAI=function()return raw end}))()
local read,confirm=timer(1)
for full=1,7200001,25 do
  raw=full%30000
  local t,n=read()
  assert(n==full and t==full*4 and confirm(n))
end
read,confirm=timer(29999)
for _,n in ipairs({29999,30000,30000,30001}) do
  raw=n%30000
  assert(read()==4*n and confirm(n))
end
for _,n in ipairs({0,29999,551,30000,-1,1.5,"1",false})do
  raw=n
  assert(read()==nil)
end
assert(not confirm(30000) and not confirm(30551))
assert(timer(0)==nil and timer(30000)==nil)
print("Q4 · acht virtuele uren, 240 overgangen, terugloop en te grote sprong herkend")
local io={current=function()return true end,invalid=function()return false end,AO="detect",M="detect"}
local check=assert(load(part("local function module0()","-- R3.7 M31 |")..
  "r37_io=check;return r37_receipt end return module0()","returns","t",{select=select,type=type,check=io}))()
local function exact()return 1 end
for _,value in ipairs({false,0,2,"1"})do assert(not check("AO",exact,1,value)) end
assert(not check("AO",exact,1,nil) and not check("AO",exact,1,1,1))
assert(not check("M",exact,1,1) and not check("M",exact,0,true))
assert(io.M=="detect" and io.AO=="detect")
assert(check("M",exact,1) and io.M=="void" and not check("M",exact,1,true))
assert(check("AO",exact,1,1) and io.AO=="one" and not check("AO",exact,1,true))
print("Modbus · weiger verkeerde teruglezing, ongeldige of gewijzigde retour")
