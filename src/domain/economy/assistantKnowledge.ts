import type { Contribution } from '../../assistant/types';

export default {
  knowledge: [{
    id: 'feature:legacyEconomy', domain: 'economy', title: '旧版人民币余额迁移',
    aliases: ['/economy/cash', '/economy/onlineBalance', '旧档现金', '旧版余额'],
    historical: true, conditions: ['迁移旧版单币种存档'],
    summary: '旧 cash 和 onlineBalance 迁入 economy.balances.CNY 下的同名账户。旧路径不能用作当前存档字段。',
    sources: ['src/domain/economy/legacy.ts#migrateLegacyEconomy'],
    related: ['variable:/economy/balances/*/cash', 'variable:/economy/balances/*/onlineBalance'],
  }, {
    id: 'feature:balances', domain: 'economy', title: '多币种账户余额与最小单位',
    aliases: ['现金余额', '账户未建立', '余额未定', '货币精度', '多币种经济'],
    summary: '按币种和账户类型查余额，整数表示该币种的最小单位。小数位数取存档币种定义的 precision。缺项表示未建账户，null 表示未定，0 表示已知为零。普通转账限同币种。',
    sources: ['src/domain/economy/accounts.ts#readBalance', 'src/domain/economy/accounts.ts#transferAmount',
      'src/domain/economy/money.ts#CurrencySchema'],
    related: ['variable:/economy/currencies/*/precision', 'command:ExchangeFunds'],
  }],
} satisfies Contribution;
