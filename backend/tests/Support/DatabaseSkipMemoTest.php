<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Tests\Integration\DatabaseAvailability;
use App\Tests\Integration\RequiresDatabase;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Result;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\SkippedTest;
use PHPUnit\Framework\TestCase;

/**
 * Sans base, le premier échec de connexion suffit : les tests d'intégration
 * suivants du même processus sont ignorés sans retenter (et sans attendre).
 */
final class DatabaseSkipMemoTest extends TestCase
{
    private const UNREACHABLE = 'Base de test injoignable (%s). Créez-la avec doctrine:database:create --env=test.';

    protected function setUp(): void
    {
        // La mémoire vaut pour tout le processus : un échec laissé en place ferait
        // ignorer les tests d'intégration suivants (la CI refuse --fail-on-skipped).
        DatabaseAvailability::reset();
    }

    protected function tearDown(): void
    {
        DatabaseAvailability::reset();
    }

    public function testAnUnreachableDatabaseIsQueriedOnlyOnceAcrossTestClasses(): void
    {
        $calls = 0;
        $entityManager = $this->entityManagerWhoseQuery(function () use (&$calls): never {
            ++$calls;

            throw new \RuntimeException('connexion refusée');
        });

        $first = $this->newTestCase();
        $second = $this->newTestCase();
        self::assertNotSame($first::class, $second::class);

        self::assertNotNull($this->skipMessageOf($first, $entityManager));
        self::assertNotNull($this->skipMessageOf($second, $entityManager));
        self::assertSame(1, $calls, 'The second class must not retry the connection.');
    }

    public function testTheSkipMessageOfAnUntriedCallRepeatsTheFirstFailure(): void
    {
        $calls = 0;
        $entityManager = $this->entityManagerWhoseQuery(function () use (&$calls): never {
            ++$calls;

            throw new \RuntimeException('connexion refusée');
        });

        $expected = sprintf(self::UNREACHABLE, 'connexion refusée');

        self::assertSame($expected, $this->skipMessageOf($this->newTestCase(), $entityManager));
        self::assertSame($expected, $this->skipMessageOf($this->newTestCase(), $entityManager));
        self::assertSame(1, $calls);
    }

    public function testASuccessfulConnectionIsNotRemembered(): void
    {
        $calls = 0;
        $entityManager = $this->entityManagerWhoseQuery(function () use (&$calls): Result {
            ++$calls;

            return $this->createStub(Result::class);
        });

        self::assertNull($this->skipMessageOf($this->newTestCase(), $entityManager));
        self::assertNull($this->skipMessageOf($this->newTestCase(), $entityManager));
        self::assertSame(2, $calls, 'A success must be re-checked on the next call.');
    }

    public function testResetForgetsTheRememberedFailure(): void
    {
        $calls = 0;
        $entityManager = $this->entityManagerWhoseQuery(function () use (&$calls): never {
            ++$calls;

            throw new \RuntimeException('connexion refusée');
        });

        self::assertNotNull($this->skipMessageOf($this->newTestCase(), $entityManager));
        self::assertSame(1, $calls);

        DatabaseAvailability::reset();

        self::assertSame(
            sprintf(self::UNREACHABLE, 'connexion refusée'),
            $this->skipMessageOf($this->newTestCase(), $entityManager),
        );
        self::assertSame(2, $calls, 'After reset() the connection must be queried again.');
    }

    /** @param callable(): mixed $onQuery */
    private function entityManagerWhoseQuery(callable $onQuery): EntityManagerInterface
    {
        $connection = $this->createStub(Connection::class);
        $connection->method('executeQuery')->willReturnCallback($onQuery);

        $entityManager = $this->createStub(EntityManagerInterface::class);
        $entityManager->method('getConnection')->willReturn($connection);

        return $entityManager;
    }

    /** The skip message the trait produces for this test case, or null when it does not skip. */
    private function skipMessageOf(TestCase $case, EntityManagerInterface $entityManager): ?string
    {
        try {
            $case->check($entityManager);
        } catch (SkippedTest $skipped) {
            return $skipped->getMessage();
        }

        return null;
    }

    /** A fresh anonymous class on each call: every one has its own copy of the trait. */
    private function newTestCase(): TestCase
    {
        static $created = 0;
        ++$created;

        return 1 === $created % 2
            ? new class('memo') extends TestCase {
                use RequiresDatabase;

                public function check(EntityManagerInterface $entityManager): void
                {
                    $this->skipUnlessDatabaseIsReachable($entityManager);
                }
            }
            : new class('memo') extends TestCase {
                use RequiresDatabase;

                public function check(EntityManagerInterface $entityManager): void
                {
                    $this->skipUnlessDatabaseIsReachable($entityManager);
                }
            };
    }
}
