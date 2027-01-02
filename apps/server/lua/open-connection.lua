-- Registers a connection unless its address has too many.
--
-- A plain counter would be wrong forever after a server crashed without
-- counting down. Each connection is therefore an entry with an end time, which
-- its server moves forward regularly. Entries of a crashed server run out.
--
-- KEYS: connections of the address
-- ARGV: connection id, maximum number, lifetime in milliseconds
--
-- Returns 1 if the connection may stay, otherwise 0.

local id, maximum, lifetime_ms = ARGV[1], tonumber(ARGV[2]), tonumber(ARGV[3])
local now = now_ms()

redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if redis.call('ZCARD', KEYS[1]) >= maximum then
  return 0
end
redis.call('ZADD', KEYS[1], now + lifetime_ms, id)
redis.call('PEXPIRE', KEYS[1], lifetime_ms)
return 1
