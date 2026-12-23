<?php

declare(strict_types=1);

namespace App\Repository;

use App\Entity\Dinner;
use App\Entity\Household;
use App\Enum\DinnerState;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;
use Symfony\Component\Uid\Uuid;

/** @extends ServiceEntityRepository<Dinner> */
class DinnerRepository extends ServiceEntityRepository
{
    private const MOMENT = 'Y-m-d H:i:s';

    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, Dinner::class);
    }

    /** What the database holds now: the writes below do not go through the entity manager. */
    public function current(Household $household): ?Dinner
    {
        $dinner = $this->findOneBy(['household' => $household]);

        if (null !== $dinner) {
            $this->getEntityManager()->refresh($dinner);
        }

        return $dinner;
    }

    /**
     * Takes the preparation of tonight's dinner, or does not.
     *
     * `$seen` is the row the caller judged replaceable. If another phone replaced
     * it in between, nothing is written and `null` is returned: that phone is the
     * one calling the model.
     */
    public function claim(Household $household, ?Dinner $seen): ?Uuid
    {
        $id = Uuid::v7();
        $now = new \DateTimeImmutable();

        $written = $this->getEntityManager()->getConnection()->executeStatement(
            <<<'SQL'
                INSERT INTO dinner (id, household_id, date, state, started_at, recipes, failure, cooked_name)
                VALUES (:id, :household, :date, :state, :now, '[]', NULL, NULL)
                ON CONFLICT (household_id) DO UPDATE SET
                    id = EXCLUDED.id, date = EXCLUDED.date, state = EXCLUDED.state, started_at = EXCLUDED.started_at,
                    recipes = EXCLUDED.recipes, failure = NULL, cooked_name = NULL
                WHERE dinner.id = CAST(:seen AS UUID)
                SQL,
            [
                'id' => (string) $id,
                'household' => (string) $household->getId(),
                'date' => $now->format('Y-m-d'),
                'state' => DinnerState::Preparing->value,
                'now' => $now->format(self::MOMENT),
                'seen' => null === $seen ? null : (string) $seen->getId(),
            ],
        );

        return 1 === $written ? $id : null;
    }

    /**
     * Nothing happens if the row was replaced meanwhile.
     *
     * @param list<array<string, mixed>> $recipes
     */
    public function complete(Uuid $id, array $recipes): void
    {
        $this->finish($id, DinnerState::Ready, $recipes, null);
    }

    public function fail(Uuid $id, ?string $reason): void
    {
        $this->finish($id, DinnerState::Failed, [], $reason);
    }

    /** Dinner is eaten, whatever it was: no other idea is prepared today. */
    public function cooked(Household $household, string $name): void
    {
        $now = new \DateTimeImmutable();

        $this->getEntityManager()->getConnection()->executeStatement(
            <<<'SQL'
                INSERT INTO dinner (id, household_id, date, state, started_at, recipes, failure, cooked_name)
                VALUES (:id, :household, :date, :state, :now, '[]', NULL, :name)
                ON CONFLICT (household_id) DO UPDATE SET
                    date = EXCLUDED.date, state = EXCLUDED.state, failure = NULL, cooked_name = EXCLUDED.cooked_name
                SQL,
            [
                'id' => (string) Uuid::v7(),
                'household' => (string) $household->getId(),
                'date' => $now->format('Y-m-d'),
                'state' => DinnerState::Cooked->value,
                'now' => $now->format(self::MOMENT),
                'name' => mb_substr($name, 0, 200),
            ],
        );
    }

    /** @param list<array<string, mixed>> $recipes */
    private function finish(Uuid $id, DinnerState $state, array $recipes, ?string $failure): void
    {
        $this->getEntityManager()->getConnection()->executeStatement(
            'UPDATE dinner SET state = :state, recipes = :recipes, failure = :failure WHERE id = :id AND state = :preparing',
            [
                'state' => $state->value,
                'recipes' => json_encode($recipes, \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_UNICODE | \JSON_PRESERVE_ZERO_FRACTION),
                'failure' => $failure,
                'id' => (string) $id,
                'preparing' => DinnerState::Preparing->value,
            ],
        );
    }
}
