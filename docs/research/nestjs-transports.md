# NestJS pack research — transport-specific behavior

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## Candidates

- **NEST-KAFKA-001.** For request-response the [Kafka guide](https://docs.nestjs.com/microservices/kafka) requires a reply subscription. Trace [subscription setup][r1] and [reply partition lookup][r2]. Missing assignment raises InvalidKafkaClientTopicException ([tests][r3]). Verify the matching topic and client before suggesting subscribeToResponseOf. Do not require this for fire-and-forget events. Broker assignment is a runtime fact.
- **NEST-GRPC-001.** The [gRPC server][r4] throws InvalidGrpcPackageException when package lookup fails ([test][r5]). Match the configured package against available descriptors. Do not infer absence from an unresolved proto loader.
- **NEST-GRPC-002.** The [gRPC guide](https://docs.nestjs.com/microservices/grpc) requires an Observable for full-duplex @GrpcStreamMethod. Keep unary and other streaming styles separate. This is a documented requirement, not a verified startup exception.

## Other transports

| Transport | Observed behavior | Fixture or boundary |
| --- | --- | --- |
| RabbitMQ | [Negative acknowledgement path][r6] | Compare [noAck modes][r7]. Do not demand a literal ack call in every handler. |
| NATS | [Subscriptions][r8] | [Per-pattern queues][r9] are supported. |
| MQTT | [Topic length check][r10] | [Limit test][r11]. An incoming broker message is not a source-code violation. |
| Redis | [Channel checks][r12] | Test [wildcard channel limits][r13] without guessing dynamic channel names. |
| TCP | [Dispatch][r14] | [Rejected handler test][r15]. Do not convert request failures to build errors. |

Custom transports need their own evidence. Never extrapolate Kafka subscription rules to other transports.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/client/client-kafka.ts#L161-L176
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/client/client-kafka.ts#L587-L635
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/client/client-kafka.spec.ts#L1497-L1524
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/server/server-grpc.ts#L1324-L1337
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/server/server-grpc.spec.ts#L150-L165
[r6]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/server/server-rmq.ts#L598-L640
[r7]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/server/server-rmq.spec.ts#L807-L844
[r8]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/server/server-nats.ts#L94-L131
[r9]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/server/server-nats.spec.ts#L338-L369
[r10]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/server/server-mqtt.ts#L440-L455
[r11]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/server/server-mqtt.spec.ts#L1025-L1047
[r12]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/server/server-redis.ts#L280-L306
[r13]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/server/server-redis.spec.ts#L621-L692
[r14]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/server/server-tcp.ts#L210-L252
[r15]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/server/server-tcp.spec.ts#L67-L83
