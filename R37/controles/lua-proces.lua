-- In-memory R37 order and process simulation. The controller entry point is
-- never run. No network, FR5 bindings, hardware or OS are visible in the chunk.
local file=assert(io.open("HMI/hmi/r37-host/dist/R37_AUTO.lua","rb"))
local text=file:read("*a")
file:close()
assert(load(text,"controller","t",{}))
local cut=assert(text:find("local function r36_service(context)",1,true))
local body=text:sub(1,cut-1)..[[
  r37_io=reader
  return r36_hmi_poll,r36_m31_order
end
return module0()
]]
local pipe=arg and arg[1]=="--pipe"
local function reply(kind)
  if kind=="void" then return end
  if kind=="one" then return 1 end
  assert(kind=="true")
  return true
end
local function run(filter,valve,condition,ao,dout,master,target)
  target=target or 1
  ao,dout,master=ao or "true",dout or "true",master or "true"
  local now,started,writes,moves,grips=0,0,0,0,0
  local last="R37P001"
  local di,coils,reg={},{},{}
  local function show(stage)
    if not pipe then return end
    io.write(stage," ",math.floor(now/700))
    for _,field in ipairs({"ROBOT_HEARTBEAT","BATCH_TARGET_ECHO","BATCH_DONE","FAULT_CODE","CYCLE_COUNT",
      "STATE","RUNNING","FAULT_ACTIVE","GLUE_ACTIVE","BATCH_COMPLETE","COMMS_OK"}) do
      io.write(" ",(assert(reg["CELL_"..field],field)))
    end
    io.write("\n")
    io.flush()
  end
  for i=1,32 do di[i]=0 end
  for i=1,16 do coils[i]=0 end
  for _,i in ipairs({3,6,8,11,12,15,16+filter,valve==1 and 2 or 16}) do di[i]=1 end
  if condition=="high" then di[13]=1 end
  coils[16]=1
  local env={type=type,select=select,math=math,ipairs=ipairs,pairs=pairs,tonumber=tonumber,
    reader={AO="detect",DO="detect",M="detect",current=function() return true end,
      invalid=function() error("Invalid simulated receipt") end,elapsed=function(t) return now-t end}}
  for name in body:gmatch("CELL_[A-Z_]+") do env[name]=name end
  for name in body:gmatch("HMI_[A-Z_]+") do env[name]=name end
  for i=0,15 do env["M31_DO_"..i]=i end
  env.ModbusMasterReadDI=function() return table.unpack(di) end
  env.ModbusMasterReadDO=function() return table.unpack(coils) end
  env.ModbusMasterWriteDO=function(_,p,n,value)
    assert(n==1 and (value[1]==0 or value[1]==1))
    writes=writes+1
    local v=value[1]
    coils[p+1]=v
    if p==0 then
      if v==1 then grips=grips+1 end
      local isValve=grips%4==2 or grips%4==3
      di[3],di[4],di[5]=1-v,isValve and 0 or v,isValve and v or 0
      if v==0 and last=="R37P081" and condition~="low" then di[13]=1 end
    elseif p==1 then di[6],di[7]=1-v,v
    elseif p==2 then di[14],di[15]=v,1-v
    elseif p==5 then di[8],di[9]=1-v,v
    elseif p==6 then di[10],di[11]=v,1-v
    else assert(p==7) end
    return reply(master)
  end
  env.ModbusSlaveReadAI=function(k)
    if k=="HMI_HEARTBEAT" then return math.floor(now/700) end
    assert(k=="HMI_BATCH_TARGET");return target
  end
  env.ModbusSlaveReadDI=function(k) return k=="HMI_START_REQ" and started or 0 end
  env.ModbusSlaveWriteAO=function(k,_,v) reg[k]=v[1];return reply(ao) end
  env.ModbusSlaveWriteDO=function(k,_,v) reg[k]=v[1];return reply(dout) end
  env.ModbusSlaveReadAO=function(k) return reg[k] end
  env.ModbusSlaveReadDO=env.ModbusSlaveReadAO
  local poll,process=assert(load(body,"R37 process","t",env))()
  assert(not poll(now).start)
  now=700
  assert(poll(now).accepted and reg.CELL_BATCH_TARGET_ECHO==target)
  show("ready")
  if pipe then assert(io.read("*l")=="START 1") end
  now=704;started=1
  local order=poll(now)
  assert(order.start and order.locked and order.published and writes==0 and moves==0)
  started=0;now=708
  if pipe then
    now=1400
    assert(poll(now).locked)
    show("running")
  end
  local pending,qty,arrival,railAt
  local context={
    clock=function() return now end,segmentTimeoutMs=2500,
    permit=function(token) return token==order.token end,
    origin=function(_,name,sha,_,point)
      return name=="point_table_R37_ALL_VM.db" and sha=="0156c359e59e7a2712836b0cf8cc3c0c1052256dc869b627d3b5ae75de981016" and point==last
    end,
    wait=function(ms)
      now=now+ms
      if railAt and now>=railAt and condition~="retained" then di[13]=0;railAt=nil end
      return true
    end,
    enqueue=function(key,token,route,index,edge,targets)
      assert(not pending and token==order.token and targets[#targets].blend==-1)
      pending,qty,arrival=key,#targets,now+100
      moves=moves+qty
      last=targets[qty].point
      return true
    end,
    arrival=function(key)
      assert(pending==key)
      if now<arrival then return {key=key,phase="pending",fault=false} end
      pending=nil
      if last=="R37P086" then railAt=now+300 end
      return {key=key,phase="arrived",fault=false,stopped=true,atTarget=true,completed=qty,
        last=last,queue=0,tableSha="0156c359e59e7a2712836b0cf8cc3c0c1052256dc869b627d3b5ae75de981016"}
    end}
  local code,done=process(order,context)
  local receipt=poll(now+4)
  if condition then
    assert(code==212 and done==0 and receipt.fault==212 and not receipt.complete)
    assert(last==({high="R37P001",low="R37P081",retained="R37P086"})[condition],last)
    if condition=="high" then assert(moves==0 and writes==0) end
  else
    assert(code==0 and done==target and receipt.complete and receipt.done==target and writes==16*target,
      string.format("F%dV%d code %s done %s point %s outputs %d",filter,valve,code,done,last,writes))
    assert(env.reader.AO==ao and env.reader.DO==dout and env.reader.M==master)
    assert(last=="R37P001" and di[13]==0)
    for i=1,15 do assert(coils[i]==0) end
  end
  if pipe then
    show("end1")
    now=now+704
    assert(poll(now).complete)
    show("end2")
  end
  return moves,writes,now
end
if pipe then run(1,1);return end
local moves,writes=0,0
for f=1,6 do for v=1,2 do
  local m,w=run(f,v)
  moves,writes=moves+m,writes+w
  for _,fault in ipairs({"low","high","retained"}) do run(f,v,fault) end
end end
assert(moves==563 and writes==192)
print("R37 Lua · 12 orders · 563 gemodelleerde bewegingen · 192 procesopdrachten · 36 DI13-fouten herkend")

local choices={"one","true","void"}
for _,ao in ipairs(choices) do for _,dout in ipairs(choices) do
  for _,master in ipairs({"true","void"}) do run(1,1,nil,ao,dout,master) end
end end
print("R37 Lua · 18 gemodelleerde combinaties van Modbus-retourtypen op F1V1")
local steps,outputs,ms=run(1,1,nil,"void","one","true",250)
assert(ms>180000)
print("R37 Lua · 250 stuks · "..steps.." bewegingen · "..outputs.." procesopdrachten · "..ms.." virtuele ms")
