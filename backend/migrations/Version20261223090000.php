<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/** Tonight's dinner ideas, prepared once a day for the whole household. */
final class Version20261223090000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Create the dinner table';
    }

    public function up(Schema $schema): void
    {
        $this->addSql(<<<'SQL'
            CREATE TABLE dinner (
              id UUID NOT NULL,
              date DATE NOT NULL,
              state VARCHAR(16) NOT NULL,
              started_at TIMESTAMP(0) WITHOUT TIME ZONE NOT NULL,
              recipes JSON NOT NULL,
              failure TEXT DEFAULT NULL,
              cooked_name VARCHAR(200) DEFAULT NULL,
              household_id UUID NOT NULL,
              PRIMARY KEY (id)
            )
        SQL);
        $this->addSql('CREATE UNIQUE INDEX uniq_dinner_household ON dinner (household_id)');
        $this->addSql(<<<'SQL'
            ALTER TABLE dinner
            ADD CONSTRAINT FK_89B4103BE79FF843 FOREIGN KEY (household_id) REFERENCES household (id) ON DELETE CASCADE NOT DEFERRABLE
        SQL);
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE dinner DROP CONSTRAINT FK_89B4103BE79FF843');
        $this->addSql('DROP TABLE dinner');
    }
}
