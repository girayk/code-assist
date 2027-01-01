# nest-passport 12.0.2

These checks apply to @nestjs/passport 12.0.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include passport.

https://github.com/nestjs/passport/blob/4740e765685085ca35ed9b0f34dda6429b3992cf/lib/passport/passport.strategy.ts#L75-L124
https://github.com/nestjs/passport/blob/4740e765685085ca35ed9b0f34dda6429b3992cf/test/common/passport-strategy.e2e-spec.ts#L6-L51
## NEST-PASSPORT-001

PassportStrategy() creates a class that extends its argument, so a value that is not a class throws "Class extends value ... is not a constructor or null" while the file is loaded.
Supply a strategy constructor as the first argument.

https://github.com/nestjs/passport/blob/6f1682366e3a1bf10016ebd2f15a8e512138bed3/lib/passport/passport.strategy.ts#L64-L80

## NEST-PASSPORT-002

PassportModule.registerAsync reads options.imports and options.useFactory immediately and requires a non-nullish options object.
Pass an async module options object, for example with useFactory and inject.

https://github.com/nestjs/passport/blob/6f1682366e3a1bf10016ebd2f15a8e512138bed3/lib/passport.module.ts#L22-L29
