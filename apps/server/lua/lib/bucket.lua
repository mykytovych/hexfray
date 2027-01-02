-- Token bucket. Placed in front of the scripts that use it.
--
-- A bucket holds up to "capacity" tokens and gets a new one every "refill_ms".
-- Each action takes one. Somebody who was quiet can do several things in a row,
-- but nobody can be faster than the refill for long.
--
-- Nothing runs in the background. The tokens are calculated from the time that
-- has passed since the last change.

-- The clock of Redis, because the clocks of several servers would disagree.
local function now_ms()
  local time = redis.call('TIME')
  return time[1] * 1000 + math.floor(time[2] / 1000)
end

local function bucket_tokens(key, capacity, refill_ms, now)
  local saved = redis.call('HMGET', key, 'tokens', 'at')
  if not saved[1] then
    return capacity
  end
  local passed = math.max(0, now - tonumber(saved[2]))
  return math.min(capacity, tonumber(saved[1]) + passed / refill_ms)
end

-- Milliseconds until there is at least one token.
local function bucket_wait(tokens, refill_ms)
  if tokens >= 1 then
    return 0
  end
  return math.ceil((1 - tokens) * refill_ms)
end

-- "keep_ms" is how long the time of the last change matters to the caller.
local function bucket_save(key, tokens, capacity, refill_ms, now, keep_ms)
  redis.call('HSET', key, 'tokens', tokens, 'at', string.format('%.0f', now))
  -- A full bucket is the same as none, so it can be forgotten by then.
  local full_ms = math.ceil((capacity - tokens) * refill_ms)
  redis.call('PEXPIRE', key, math.max(full_ms, keep_ms or 0) + 1000)
end
