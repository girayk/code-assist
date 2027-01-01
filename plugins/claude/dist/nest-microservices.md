# nest-microservices 12.7.2

These checks apply to @nestjs/microservices 12.7.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include messageHandler, grpc, kafka, rpcFilter.

https://github.com/nestjs/nest/tree/v12.7.2/packages/microservices
## NEST-MS-001

Advisory only. This check cannot block a change.

Nest looks for @MessagePattern and @EventPattern only in controllers. A handler in a provider is ignored: the application starts, and the client gets "There is no matching message handler defined in the remote service."
Register this class as a controller or move the method to one.

https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/microservices-module.ts#L76-L112

## NEST-MS-002

Advisory only. This check cannot block a change.

An RPC exception filter should return an Observable. A plain value is sent to the client as a normal answer, and a filter that returns nothing falls back to the default error.
Return throwError(() => exception), or an Observable with the answer.

https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/exceptions/rpc-exceptions-handler.ts#L31-L69

## NEST-KAFKA-001

new ClientKafka() reads properties of its client and consumer options at once. null replaces the default object, so the constructor throws a TypeError.
Omit the option or supply a configuration object.

https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/client/client-kafka.ts#L132-L158

## NEST-GRPC-001

gRPC definition loading requires exactly one of protoPath and packageDefinition.
Choose a proto path or a preloaded package definition.

https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/helpers/grpc-helpers.ts#L9-L17
https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/helpers/grpc-helpers.spec.ts#L7-L48
