# nest-cqrs 12.1.3

These checks apply to @nestjs/cqrs 12.1.3. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include cqrs.

https://github.com/nestjs/cqrs/blob/8e6440476991bd5bf3911b29e8e00f11e5dda812/src/command-bus.ts#L107-L142
https://github.com/nestjs/cqrs/blob/8e6440476991bd5bf3911b29e8e00f11e5dda812/test/e2e/basic-flows.spec.ts#L51-L102
https://github.com/nestjs/cqrs/blob/8e6440476991bd5bf3911b29e8e00f11e5dda812/src/query-bus.ts#L106-L145
https://docs.nestjs.com/recipes/cqrs
## NEST-CQRS-001

Advisory only. This check cannot block a change.

When CqrsModule is imported, a @CommandHandler provider without an execute method stops the startup with InvalidCommandHandlerException. A request-scoped handler fails only when its command is executed.
Implement execute on the registered handler instance.

https://github.com/nestjs/cqrs/blob/9749fb760a231a10950f86d80292d2797c28f5f8/src/command-bus.ts#L123-L127

## NEST-CQRS-002

Advisory only. This check cannot block a change.

When CqrsModule is imported, a @QueryHandler provider without an execute method stops the startup with InvalidQueryHandlerException. A request-scoped handler fails only when its query is executed.
Implement execute on the registered handler instance.

https://github.com/nestjs/cqrs/blob/9749fb760a231a10950f86d80292d2797c28f5f8/src/query-bus.ts#L126-L130

## NEST-CQRS-003

Advisory only. This check cannot block a change.

@CommandHandler and @QueryHandler store metadata on their argument. A missing value, text or number throws while the class is defined. An object, a list or an arrow function is accepted, but no command or query ever reaches the handler.
Pass the command or query class, for example @CommandHandler(CreateOrderCommand).

https://github.com/nestjs/cqrs/blob/9749fb760a231a10950f86d80292d2797c28f5f8/src/decorators/command-handler.decorator.ts#L24-L28

## NEST-CQRS-004

CommandBus.execute reads the prototype of the command it is given, which fails when no command is passed.
Pass a command instance, for example commandBus.execute(new CreateOrderCommand()).

https://github.com/nestjs/cqrs/blob/9749fb760a231a10950f86d80292d2797c28f5f8/src/command-bus.ts#L180-L190

## NEST-CQRS-005

QueryBus.execute reads the prototype of the query it is given, which fails when no query is passed.
Pass a query instance, for example queryBus.execute(new GetOrderQuery(id)).

https://github.com/nestjs/cqrs/blob/9749fb760a231a10950f86d80292d2797c28f5f8/src/query-bus.ts#L174-L184
