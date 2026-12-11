import { prisma } from "@/lib/db";

import { findBusiness, getBusinesses } from "@/lib/businesses";

export type CollectionSearchBusiness = string;

/** 区分の判定基準の初期値（マスタの`defaultPolicy`）。 */
async function defaultPolicyOf(business: CollectionSearchBusiness): Promise<string> {
  return findBusiness(await getBusinesses(), business)?.defaultPolicy ?? "";
}

export type CollectionSearchPolicyView = { business: CollectionSearchBusiness; policy: string; pendingInstruction: string | null; updatedAt: Date };

export async function getCollectionSearchPolicy(business: CollectionSearchBusiness): Promise<CollectionSearchPolicyView> {
  return prisma.collectionSearchPolicy.upsert({
    where: { business }, create: { business, policy: await defaultPolicyOf(business) }, update: {},
  });
}

export async function getCollectionSearchPolicies(): Promise<Record<CollectionSearchBusiness, CollectionSearchPolicyView>> {
  const businesses = await getBusinesses();
  const views = await Promise.all(businesses.map((def) => getCollectionSearchPolicy(def.key)));
  return Object.fromEntries(businesses.map((def, index) => [def.key, views[index]]));
}
