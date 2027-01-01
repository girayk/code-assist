# nest-event-emitter 12.0.3

These checks apply to @nestjs/event-emitter 12.0.3. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include eventListener.

https://github.com/nestjs/event-emitter/blob/0da6eeabe239abfdf2724034b543857ad4027ff2/lib/event-subscribers.loader.ts#L65-L124
https://github.com/nestjs/event-emitter/blob/0da6eeabe239abfdf2724034b543857ad4027ff2/lib/event-subscribers.loader.ts#L195-L234
https://github.com/nestjs/event-emitter/blob/0da6eeabe239abfdf2724034b543857ad4027ff2/lib/event-subscribers.loader.ts#L139-L188
## NEST-EVENT-001

Advisory only. This check cannot block a change.

@OnEvent on a class, a getter, a property or a parameter throws a TypeError while the class is defined, because there is no method to attach the event to.
Move OnEvent to the listener method.

https://github.com/nestjs/event-emitter/blob/57ccfc93d42a8b059559e095202f8f10b1f57f42/lib/decorators/on-event.decorator.ts#L38-L51
