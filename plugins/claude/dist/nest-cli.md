# nest-cli 12.0.15

These checks apply to @nestjs/cli 12.0.15. Read the linked upstream evidence before changing a covered behavior.

https://github.com/nestjs/nest-cli/blob/05f04311b3bf7ad5e0f5eb497eaf39d2bbeecf7c/lib/utils/project-utils.ts#L9-L58
https://github.com/nestjs/nest-cli/blob/05f04311b3bf7ad5e0f5eb497eaf39d2bbeecf7c/test/lib/utils/project-utils.spec.ts#L92-L168
## NEST-CLI-001

The Nest CLI parses a nonempty nest-cli.json as strict JSON. A comment, a trailing comma, a byte order mark or the value null stops every command that loads the file.
Fix the JSON syntax and use an object to represent the configuration, or leave the file empty to use defaults.

https://github.com/nestjs/nest-cli/blob/05f04311b3bf7ad5e0f5eb497eaf39d2bbeecf7c/lib/configuration/nest-configuration.loader.ts#L39-L47
