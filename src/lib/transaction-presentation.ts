export type KnownTransactionType = 'TOPUP' | 'ONBOARDING_BONUS' | 'SUBSCRIPTION' | 'BUY' | 'REFUND';

export type TransactionTone = 'credit' | 'subscription' | 'debit' | 'refund' | 'neutral';

export type TransactionPresentation = {
  label: string;
  sign: '+' | '-' | '';
  tone: TransactionTone;
};

/** Возвращает название операции, знак и стиль отображения в журнале платежей. */
export function describeTransactionType(type: string): TransactionPresentation {
  switch (type) {
    case 'TOPUP':
      return { label: 'Пополнение', sign: '+', tone: 'credit' };
    case 'ONBOARDING_BONUS':
      return { label: 'Стартовый бонус', sign: '+', tone: 'credit' };
    case 'SUBSCRIPTION':
      return { label: 'Оплата подписки', sign: '', tone: 'subscription' };
    case 'BUY':
      return { label: 'Покупка лида', sign: '-', tone: 'debit' };
    case 'REFUND':
      return { label: 'Возврат', sign: '-', tone: 'refund' };
    default:
      return { label: 'Операция', sign: '', tone: 'neutral' };
  }
}
