-- AlterTable
ALTER TABLE "carts" ADD COLUMN     "recipient_allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "recipient_allergies_confirmed" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "recipient_diet" "Diet",
ADD COLUMN     "recipient_name" TEXT,
ADD COLUMN     "recipient_type" TEXT NOT NULL DEFAULT 'self';

-- AlterTable
ALTER TABLE "order_confirmations" ADD COLUMN     "recipient_allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "recipient_allergies_confirmed" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "recipient_diet" "Diet",
ADD COLUMN     "recipient_name" TEXT,
ADD COLUMN     "recipient_type" TEXT NOT NULL DEFAULT 'self';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "recipient_allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "recipient_allergies_confirmed" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "recipient_diet" "Diet",
ADD COLUMN     "recipient_name" TEXT,
ADD COLUMN     "recipient_type" TEXT NOT NULL DEFAULT 'self';
