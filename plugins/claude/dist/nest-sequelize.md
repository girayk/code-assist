# nest-sequelize 12.0.1

These checks apply to @nestjs/sequelize 12.0.1. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include sequelizeRegistration.

https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/sequelize-core.module.ts#L163-L195
https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/tests/unit/sequelize-core-retry.spec.ts#L32-L104
https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/sequelize.module.ts
https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/sequelize.providers.ts
https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/common/sequelize.decorators.ts
https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/common/sequelize.utils.ts
https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/sequelize.constants.ts
## NEST-SEQUELIZE-002

@InjectModel() throws CircularDependencyException while the class is defined when the model is undefined or null. The usual cause is a circular import.
Pass a defined model class.

https://github.com/nestjs/sequelize/blob/57db7b1741396c90e1ef46dc293eccfecfccf0aa/lib/common/sequelize.utils.ts#L20-L28

## NEST-SEQUELIZE-001

getModelToken() throws CircularDependencyException when the model is undefined or null. The usual cause is a circular import.
Pass a defined model class.

https://github.com/nestjs/sequelize/blob/57db7b1741396c90e1ef46dc293eccfecfccf0aa/lib/common/sequelize.utils.ts#L20-L28

## NEST-SEQUELIZE-003

Advisory only. This check cannot block a change.

Check that the model is visible to the owning module on the requested Sequelize connection.
Register the model with SequelizeModule.forFeature on the requested connection, or make its model provider visible through a module import.

https://github.com/nestjs/sequelize/blob/57db7b1741396c90e1ef46dc293eccfecfccf0aa/lib/sequelize.module.ts#L24-L35
https://github.com/nestjs/sequelize/blob/57db7b1741396c90e1ef46dc293eccfecfccf0aa/tests/e2e/sequelize.spec.ts#L10-L31
