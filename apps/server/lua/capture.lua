-- Captures one cell for a team.
--
-- Redis runs a script from start to end without running anything else in
-- between. Two players who click the same cell at the same moment are therefore
-- handled one after the other, and the scores always match the owners.
--
-- KEYS: meta, owners, holders, team scores, player scores, region sequences, events
-- ARGV: cell, region, player id, team id, maximum number of unsaved events,
--       channel for live updates
--
-- Returns {'captured', seq} or {'rejected', reason}.

local meta, owners, holders = KEYS[1], KEYS[2], KEYS[3]
local team_scores, player_scores = KEYS[4], KEYS[5]
local region_seqs, events = KEYS[6], KEYS[7]

local cell, region, player = ARGV[1], ARGV[2], ARGV[3]
local team = tonumber(ARGV[4])
local max_unsaved = tonumber(ARGV[5])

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

-- The clock of Redis, because the clocks of several servers would disagree.
-- Formatted by hand: Lua would shorten a number this long to 1.79e+12.
local time = redis.call('TIME')
local captured_at = string.format('%.0f', time[1] * 1000 + math.floor(time[2] / 1000))

redis.call('XADD', events, '*',
  'matchId', match_id, 'seq', seq, 'cell', cell, 'player', player,
  'team', team, 'previous', previous, 'at', captured_at)

-- Published by the script, so that messages have the order of the numbers.
redis.call('PUBLISH', ARGV[6],
  table.concat({ epoch, seq, cell, region, region_seq, team }, ' '))

return { 'captured', seq }
