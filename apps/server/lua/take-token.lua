-- Takes one token from a bucket.
--
-- KEYS: bucket
-- ARGV: capacity, milliseconds per token
--
-- Returns 0 if there was a token, or the milliseconds until the next one.

local capacity, refill_ms = tonumber(ARGV[1]), tonumber(ARGV[2])
local now = now_ms()
local tokens = bucket_tokens(KEYS[1], capacity, refill_ms, now)
local wait = bucket_wait(tokens, refill_ms)
if wait == 0 then
  bucket_save(KEYS[1], tokens - 1, capacity, refill_ms, now)
end
return wait
