-- Восстанавливаем цену общей PRO-подписки в рублях для уже развёрнутых баз.
UPDATE "Category"
SET "subscriptionPrice" = 1000
WHERE ("id" = 'GLOBAL_PRO' OR "slug" = 'global_pro') AND "subscriptionPrice" = 100000;
