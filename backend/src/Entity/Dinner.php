<?php

declare(strict_types=1);

namespace App\Entity;

use App\Enum\DinnerState;
use App\Repository\DinnerRepository;
use Doctrine\ORM\Mapping as ORM;
use Symfony\Component\Uid\Uuid;

/**
 * Tonight's dinner ideas: one row per household, replaced every day.
 *
 * One model call gives up to three recipes, which serve every phone of the
 * household until the evening. `id` changes with each preparation, so an
 * operation key built on it names one evening and one recipe.
 *
 * Read only: every write goes through `DinnerRepository`, in one SQL statement
 * each, because two phones opening the application together must not both call
 * the model.
 */
#[ORM\Entity(repositoryClass: DinnerRepository::class, readOnly: true)]
#[ORM\Table(name: 'dinner')]
#[ORM\UniqueConstraint(name: 'uniq_dinner_household', columns: ['household_id'])]
class Dinner
{
    #[ORM\Id]
    #[ORM\Column(type: 'uuid')]
    private Uuid $id;

    #[ORM\ManyToOne(targetEntity: Household::class)]
    #[ORM\JoinColumn(nullable: false, onDelete: 'CASCADE')]
    private Household $household;

    #[ORM\Column(type: 'date_immutable')]
    private \DateTimeImmutable $date;

    #[ORM\Column(length: 16, enumType: DinnerState::class)]
    private DinnerState $state;

    #[ORM\Column(type: 'datetime_immutable')]
    private \DateTimeImmutable $startedAt;

    /** @var list<array<string, mixed>> as served by `RecipeSuggestionService`, without their plan */
    #[ORM\Column(type: 'json')]
    private array $recipes;

    /** What to tell the household when nothing came out, in words made for it. */
    #[ORM\Column(type: 'text', nullable: true)]
    private ?string $failure;

    #[ORM\Column(length: 200, nullable: true)]
    private ?string $cookedName;

    public function getId(): Uuid
    {
        return $this->id;
    }

    public function getDate(): \DateTimeImmutable
    {
        return $this->date;
    }

    public function getState(): DinnerState
    {
        return $this->state;
    }

    public function getStartedAt(): \DateTimeImmutable
    {
        return $this->startedAt;
    }

    /** @return list<array<string, mixed>> */
    public function getRecipes(): array
    {
        return $this->recipes;
    }

    public function getFailure(): ?string
    {
        return $this->failure;
    }

    public function getCookedName(): ?string
    {
        return $this->cookedName;
    }
}
