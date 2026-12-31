-- Controller peer in memory. Only the greeting, clock and protocol from the
-- exact packaged code run here. The sandbox has no controller or motion API.
local f=assert(io.open("HMI/hmi/r37-host/dist/R37_AUTO.lua","rb"))
local s=f:read("*a")
f:close()
local function part(a,b)
  return s:sub(assert(s:find(a,1,true)),assert(s:find(b,1,true))-1)
end
local body=part("local function module2()","local consumed=false")..
  part("local function invitation(id,timeout)","local function connected(id,timeout)")..
  "return invitation,module2(),module3(),module4()"
local function tick()return assert(tonumber(io.read("*l")))end
local raw=tick()
local env={type=type,select=select,string=string,math=math,ipairs=ipairs,tonumber=tonumber,
  AI3=103,ModbusSlaveReadAI=function()return raw end,
  SocketReceive=function()return 1,assert(io.read("*l")).."\n" end,
  SocketSend=function(_,line)io.write(line);io.flush();return 0 end}
local invite,connect,timer,wire=assert(load(body,"q4","t",env))()
local begin=assert(invite(0,1800))
local h=assert(connect(wire(0,1800,begin),timer(begin.word)))
assert(h.AO=="detect" and h.DO=="detect" and h.M=="detect")
local function constant(k)return assert(s:match('local '..k..'="([a-f0-9]+)"'))end
raw=tick()
assert(h.current(begin.sid,"R37_AUTO.lua","point_table_R37_ALL_VM.db",
  constant("TABLE_SHA"),constant("DESIGN_LUA"),constant("SOURCE")))
raw=tick()
assert(h.permit({},begin.sid))
print("OK")
