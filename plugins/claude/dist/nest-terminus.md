# nest-terminus 12.2.1

These checks apply to @nestjs/terminus 12.2.1. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include health, healthSessionDown, healthAttemptCache.

https://github.com/nestjs/terminus/blob/b89a846027d47685a10623098e35865cfc5daebc/lib/health-indicator/memory/memory.health.ts#L38-L72
https://github.com/nestjs/terminus/blob/b89a846027d47685a10623098e35865cfc5daebc/lib/utils/units.ts#L57-L68
## NEST-HEALTH-002

checkHeap() and checkRSS() throw "Invalid size" for a text that is not a number followed directly by kb, mb, gb or tb in lower case.
Use a number of bytes or a text such as '150mb'.

https://github.com/nestjs/terminus/blob/1008495fcb0d5d6fff0da65a70537c53d8c7a2c3/lib/utils/units.ts#L57-L68
https://github.com/nestjs/terminus/blob/1008495fcb0d5d6fff0da65a70537c53d8c7a2c3/lib/utils/units.spec.ts#L46-L71

## NEST-HEALTH-003

checkStorage() throws "Invalid size" when threshold is a text that is not a number followed directly by kb, mb, gb or tb in lower case.
Use a number of bytes or a text such as '50gb'.

https://github.com/nestjs/terminus/blob/1008495fcb0d5d6fff0da65a70537c53d8c7a2c3/lib/utils/units.ts#L57-L68
https://github.com/nestjs/terminus/blob/1008495fcb0d5d6fff0da65a70537c53d8c7a2c3/lib/health-indicator/disk/disk.health.spec.ts#L55-L60

## NEST-HEALTH-004

Advisory only. This check cannot block a change.

checkStorage() without options throws a TypeError. Text, a number or a list has no threshold, so the check always reports "down".
Pass { path, threshold } or { path, thresholdPercent }.

https://github.com/nestjs/terminus/blob/1008495fcb0d5d6fff0da65a70537c53d8c7a2c3/lib/health-indicator/disk/disk.health.ts#L64-L69

## NEST-HEALTH-005

Advisory only. This check cannot block a change.

pingCheck() calls verify with the response. When verify is not a function, the check does not throw; it reports "down" with "verify is not a function".
Pass a function such as verify: (response) => response.status === 204, or omit verify.

https://github.com/nestjs/terminus/blob/1008495fcb0d5d6fff0da65a70537c53d8c7a2c3/lib/health-indicator/http/fetch.health.ts#L134-L138

## NEST-HEALTH-007

cacheFor() parses its duration argument, so an omitted TTL throws instead of caching the attempt.
Pass a TTL in milliseconds or as a duration string, for example cacheFor('30s').

https://github.com/nestjs/terminus/blob/1008495fcb0d5d6fff0da65a70537c53d8c7a2c3/lib/health-indicator/service/health-check-attempt.ts#L325-L331

## NEST-HEALTH-006

The status key is reserved: down() writes the status itself and throws when the additional data supplies it.
Put the detail under another key, for example down({ reason: 'timeout' }).

https://github.com/nestjs/terminus/blob/1008495fcb0d5d6fff0da65a70537c53d8c7a2c3/lib/health-indicator/service/health-indicator-session.ts#L32-L40
https://github.com/nestjs/terminus/blob/1008495fcb0d5d6fff0da65a70537c53d8c7a2c3/lib/health-indicator/service/health-indicator-session.spec.ts#L27-L31
