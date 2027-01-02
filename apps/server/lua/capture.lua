-- Captures one cell for a team.
--
-- Redis runs a script from start to end without running anything else in
-- between. Two players who click the same cell at the same moment are therefore
-- handled one after the other, and the scores always match the owners.
--
-- KEYS: meta, owners, holders, team scores, player scores, region sequences, events,
--       bucket of the player, bucket of the network address
-- ARGV: cell, region, player id, team id, maximum number of unsaved events,
--       channel for live updates, cooldown, capacity and milliseconds per token
--       of the player, the same two for the address
--
-- Returns {'captured', seq, wait}, {'limited', scope, wait} or {'rejected', reason}.
-- "wait" is the time in milliseconds until the player can capture again.

local meta, owners, holders = KEYS[1], KEYS[2], KEYS[3]
local team_scores, player_scores = KEYS[4], KEYS[5]
local region_seqs, events = KEYS[6], KEYS[7]
local player_bucket, address_bucket = KEYS[8], KEYS[9]

local cell, region, player = ARGV[1], ARGV[2], ARGV[3]
local team = tonumber(ARGV[4])
local max_unsaved = tonumber(ARGV[5])
local cooldown_ms = tonumber(ARGV[7])
local player_capacity, player_refill_ms = tonumber(ARGV[8]), tonumber(ARGV[9])
local address_capacity, address_refill_ms = tonumber(ARGV[10]), tonumber(ARGV[11])

-- Without meta the state is missing or being rebuilt. Writing now would start
-- a second history from number 1.
local match_id, epoch = unpack(redis.call('HMGET', meta, 'matchId', 'epoch'))
if not match_id then
  return { 'rejected', 'unavailable' }
end

-- PostgreSQL is not keeping up or is down. Refusing captures is better than
-- filling the memory and losing more of them later.
if redis.call('XLEN', events) >= max_unsaved then
  return { 'rejected', 'unavailable' }
end

-- One byte per cell. GETRANGE returns an empty string past the end.
local previous = string.byte(redis.call('GETRANGE', owners, cell, cell))
if not previous then
  return { 'rejected', 'unknown_cell' }
end
if previous == team then
  return { 'rejected', 'already_owned' }
end

-- Limits are checked in the same step as the capture. With a separate command,
-- many requests at once could all see the last free token.
local now = now_ms()
local player_tokens = bucket_tokens(player_bucket, player_capacity, player_refill_ms, now)
local last_capture = tonumber(redis.call('HGET', player_bucket, 'at') or 0)
local player_wait = math.max(last_capture + cooldown_ms - now,
  bucket_wait(player_tokens, player_refill_ms))
if player_wait > 0 then
  return { 'limited', 'player', player_wait }
end

local address_tokens = bucket_tokens(address_bucket, address_capacity, address_refill_ms, now)
local address_wait = bucket_wait(address_tokens, address_refill_ms)
if address_wait > 0 then
  return { 'limited', 'address', address_wait }
end

player_tokens = player_tokens - 1
bucket_save(player_bucket, player_tokens, player_capacity, player_refill_ms, now, cooldown_ms)
bucket_save(address_bucket, address_tokens - 1, address_capacity, address_refill_ms, now)

local seq = redis.call('HINCRBY', meta, 'seq', 1)
local region_seq = redis.call('HINCRBY', region_seqs, region, 1)

if previous ~= 0 then
  redis.call('HINCRBY', team_scores, previous, -1)
  local holder = redis.call('HGET', holders, cell)
  if tonumber(redis.call('ZINCRBY', player_scores, -1, holder)) <= 0 then
    redis.call('ZREM', player_scores, holder)
  end
end

redis.call('SETRANGE', owners, cell, string.char(team))
redis.call('HSET', holders, cell, player)
redis.call('HINCRBY', team_scores, team, 1)
redis.call('ZINCRBY', player_scores, 1, player)

-- Formatted by hand: Lua would shorten a number this long to 1.79e+12.
local captured_at = string.format('%.0f', now)

redis.call('XADD', events, '*',
  'matchId', match_id, 'seq', seq, 'cell', cell, 'player', player,
  'team', team, 'previous', previous, 'at', captured_at)

-- Published by the script, so that messages have the order of the numbers.
redis.call('PUBLISH', ARGV[6],
  table.concat({ epoch, seq, cell, region, region_seq, team }, ' '))

return { 'captured', seq, math.max(cooldown_ms, bucket_wait(player_tokens, player_refill_ms)) }
