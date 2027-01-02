-- Reads the complete live state of a city at one moment.
--
-- Separate commands could run before and after a capture. The owners would then
-- already include a capture that the sequence numbers do not know yet.
--
-- KEYS: meta, owners, region sequences
--
-- Returns {epoch, seq, owners, {region, seq, region, seq, ...}}, or nil while
-- there is no state.

local epoch = redis.call('HGET', KEYS[1], 'epoch')
if not epoch then
  return nil
end

return {
  epoch,
  tonumber(redis.call('HGET', KEYS[1], 'seq')),
  redis.call('GET', KEYS[2]),
  redis.call('HGETALL', KEYS[3]),
}
