# Contributing to SteadyStats

Run `npm test` before opening a pull request. Tests use mocked GitHub responses and never hit the network.

Keep calculation changes separate from reliability changes. The rank formula and stat definitions match anuraghazra/github-readme-stats at commit d650a91 on purpose, credit that project in any change touching definitions.

Never commit a token. Operator tokens belong in platform secrets only.
