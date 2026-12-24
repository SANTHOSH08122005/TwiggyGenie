-- AlterTable
ALTER TABLE "order_confirmations" ADD COLUMN     "delivery_address" TEXT;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "cancel_reason" TEXT;
