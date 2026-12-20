<?php

declare(strict_types=1);

namespace App\Repository;

use App\Entity\Household;
use App\Entity\StockItem;
use App\Entity\StockMovement;
use App\Enum\MovementType;
use App\Enum\StockOperationType;
use App\Enum\Unit;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/** @extends ServiceEntityRepository<StockMovement> */
class StockMovementRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, StockMovement::class);
    }

    /** @return list<StockMovement> */
    public function findForStockItem(StockItem $item, int $limit = 100): array
    {
        return $this->createQueryBuilder('m')
            ->andWhere('m.stockItem = :item')
            ->setParameter('item', $item->getId(), 'uuid')
            ->orderBy('m.createdAt', 'DESC')
            ->setMaxResults($limit)
            ->getQuery()
            ->getResult();
    }

    /**
     * Variantes consommées depuis `$since`, hors confirmations de recette —
     * celles-ci ont leur propre signal, {@see findVariantIdsRecentlyUsedInRecipe()}.
     *
     * @return list<string>
     */
    public function findVariantIdsRecentlyConsumed(Household $household, \DateTimeImmutable $since): array
    {
        return $this->recentConsumptionVariantIds($household, $since, viaRecipe: false);
    }

    /**
     * Variantes consommées depuis `$since` via une confirmation de recette.
     *
     * @return list<string>
     */
    public function findVariantIdsRecentlyUsedInRecipe(Household $household, \DateTimeImmutable $since): array
    {
        return $this->recentConsumptionVariantIds($household, $since, viaRecipe: true);
    }

    /**
     * For each variant of the household, the date of its latest consumption by
     * a recipe confirmation since `$since` — one query for the whole household.
     *
     * @return array<string, \DateTimeImmutable> variant id => latest recipe use
     */
    public function findLastRecipeUseByVariant(Household $household, \DateTimeImmutable $since): array
    {
        /** @var list<array{variantId: string, lastUsedAt: string}> $rows */
        $rows = $this->createQueryBuilder('m')
            ->select('IDENTITY(s.variant) AS variantId', 'MAX(m.createdAt) AS lastUsedAt')
            ->join('m.stockItem', 's')
            ->join('m.operation', 'o')
            ->andWhere('s.household = :household')
            ->andWhere('m.type = :type')
            ->andWhere('o.type = :recipeType')
            ->andWhere('m.createdAt >= :since')
            ->groupBy('s.variant')
            ->setParameter('household', $household->getId(), 'uuid')
            ->setParameter('type', MovementType::Consumption)
            ->setParameter('recipeType', StockOperationType::RecipeConfirmation)
            ->setParameter('since', $since)
            ->getQuery()
            ->getArrayResult();

        $uses = [];
        foreach ($rows as $row) {
            $uses[(string) $row['variantId']] = new \DateTimeImmutable((string) $row['lastUsedAt']);
        }

        return $uses;
    }

    /**
     * Les mouvements de consommation réelle depuis `$since`, par variante — la matière
     * première de {@see \App\Service\Shopping\ConsumptionRateEstimator}.
     *
     * `MovementType::Consumption` uniquement : les jets (`Deletion`) et les
     * congélations (`Correction`, delta nul) sont déjà exclus par construction,
     * sans qu'il soit nécessaire de filtrer sur `reason` (voir `StockService`).
     *
     * @return list<array{variantId: string, quantity: float, unit: Unit, createdAt: \DateTimeImmutable}>
     */
    public function findConsumptionSince(Household $household, \DateTimeImmutable $since): array
    {
        /** @var list<array{variantId: string, quantity: float, unit: Unit, createdAt: \DateTimeImmutable}> $rows */
        $rows = $this->createQueryBuilder('m')
            ->select('IDENTITY(s.variant) AS variantId', 'm.quantity AS quantity', 'm.unit AS unit', 'm.createdAt AS createdAt')
            ->join('m.stockItem', 's')
            ->andWhere('s.household = :household')
            ->andWhere('m.type = :type')
            ->andWhere('m.createdAt >= :since')
            ->setParameter('household', $household->getId(), 'uuid')
            ->setParameter('type', MovementType::Consumption)
            ->setParameter('since', $since)
            ->getQuery()
            ->getArrayResult();

        return $rows;
    }

    /** @return list<string> */
    private function recentConsumptionVariantIds(Household $household, \DateTimeImmutable $since, bool $viaRecipe): array
    {
        $qb = $this->createQueryBuilder('m')
            ->select('DISTINCT IDENTITY(s.variant) AS variantId')
            ->join('m.stockItem', 's')
            ->leftJoin('m.operation', 'o')
            ->andWhere('s.household = :household')
            ->andWhere('m.type = :type')
            ->andWhere('m.createdAt >= :since')
            ->setParameter('household', $household->getId(), 'uuid')
            ->setParameter('type', MovementType::Consumption)
            ->setParameter('since', $since);

        if ($viaRecipe) {
            $qb->andWhere('o.type = :recipeType')->setParameter('recipeType', StockOperationType::RecipeConfirmation);
        } else {
            $qb->andWhere('o.id IS NULL OR o.type != :recipeType')->setParameter('recipeType', StockOperationType::RecipeConfirmation);
        }

        /** @var list<array{variantId: string}> $rows */
        $rows = $qb->getQuery()->getArrayResult();

        return array_column($rows, 'variantId');
    }
}
