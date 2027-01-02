-- Moves the end time of open connections forward.
--
-- Connections that are missing are added again, even above the maximum: they
-- exist, and Redis may have lost its data.
--
-- KEYS: connections of each address
-- ARGV: lifetime in milliseconds, then a connection id for each key

local lifetime_ms = tonumber(ARGV[1])
local now = now_ms()
for index, key in ipairs(KEYS) do
  redis.call('ZADD', key, now + lifetime_ms, ARGV[index + 1])
  redis.call('PEXPIRE', key, lifetime_ms)
end
