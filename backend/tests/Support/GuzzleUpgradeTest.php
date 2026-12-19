<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Composer\InstalledVersions;
use GuzzleHttp\Client;
use GuzzleHttp\Exception\ConnectException;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Psr7\Request;
use GuzzleHttp\Psr7\Response;
use Http\Discovery\Psr18ClientDiscovery;
use PHPUnit\Framework\TestCase;
use Psr\Http\Client\ClientInterface;
use Psr\Http\Client\NetworkExceptionInterface;

/**
 * guzzlehttp/guzzle 8.0.0 carries eight security advisories fixed by 8.8.1:
 * the lock, the installed vendor and the constraint stay on a fixed 8.x, and
 * Guzzle still works as the PSR-18 transport the Anthropic SDK discovers.
 */
final class GuzzleUpgradeTest extends TestCase
{
    private const PACKAGE = 'guzzlehttp/guzzle';

    private const FIXED_VERSION = '8.8.1';

    private const NEXT_MAJOR = '9.0.0';

    private const URI = 'https://api.example.test/v1/messages';

    /** Guards the lock against a guzzle release that still carries the advisories. */
    public function testComposerLockLocksGuzzleAtAFixedVersionOfMajor8(): void
    {
        $version = $this->lockedGuzzleVersion();

        self::assertTrue(
            version_compare($version, self::FIXED_VERSION, '>='),
            sprintf('composer.lock locks %s %s, below %s which fixes its advisories.', self::PACKAGE, $version, self::FIXED_VERSION),
        );
        self::assertTrue(
            version_compare($version, self::NEXT_MAJOR, '<'),
            sprintf('composer.lock locks %s %s, outside major 8.', self::PACKAGE, $version),
        );
    }

    /** Guards against a vendor directory that serves another guzzle than the lock. */
    public function testInstalledGuzzleIsTheLockedVersion(): void
    {
        $installed = InstalledVersions::getPrettyVersion(self::PACKAGE);
        self::assertIsString($installed, sprintf('%s is not installed.', self::PACKAGE));

        self::assertSame(
            $this->lockedGuzzleVersion(),
            ltrim($installed, 'v'),
            sprintf('The installed %s is not the version locked in composer.lock.', self::PACKAGE),
        );
    }

    /** Guards the composer.json constraint: a ^8 range whose minimum the lock satisfies. */
    public function testComposerJsonConstraintIsA8RangeSatisfiedByTheLock(): void
    {
        $constraint = $this->json('composer.json')['require'][self::PACKAGE] ?? null;
        self::assertIsString($constraint, sprintf('composer.json does not require %s.', self::PACKAGE));

        self::assertSame(
            1,
            preg_match('/^\^8\.(\d+)(?:\.(\d+))?$/', $constraint, $matches),
            sprintf('composer.json requires %s "%s", not a ^8.N or ^8.N.P constraint.', self::PACKAGE, $constraint),
        );

        $minimum = sprintf('8.%s.%s', $matches[1], $matches[2] ?? '0');
        $locked = $this->lockedGuzzleVersion();

        self::assertTrue(
            version_compare($minimum, $locked, '<='),
            sprintf('The minimum %s of "%s" is above the locked version %s.', $minimum, $constraint, $locked),
        );
    }

    /** Guards the PSR-18 round trip: the response and the request pass through unchanged. */
    public function testSendRequestReturnsTheResponseAndSendsTheRequestUnchanged(): void
    {
        $mock = new MockHandler([new Response(200, ['Content-Type' => 'application/json'], '{"ok":true}')]);
        $client = $this->client($mock);

        $response = $client->sendRequest($this->request());

        self::assertSame(200, $response->getStatusCode());
        self::assertSame('{"ok":true}', (string) $response->getBody());

        $sent = $mock->getLastRequest();
        self::assertNotNull($sent, 'The mock handler received no request.');
        self::assertSame('POST', $sent->getMethod());
        self::assertSame(self::URI, (string) $sent->getUri());
        self::assertSame('{"q":1}', (string) $sent->getBody());
    }

    /** Guards PSR-18 semantics: an error status is a response, not an exception. */
    public function testSendRequestReturnsErrorStatusesWithoutThrowing(): void
    {
        $client = $this->client(new MockHandler([new Response(404), new Response(500)]));

        self::assertSame(404, $client->sendRequest($this->request())->getStatusCode());
        self::assertSame(500, $client->sendRequest($this->request())->getStatusCode());
    }

    /** Guards PSR-18 semantics: a connection failure surfaces as a NetworkExceptionInterface. */
    public function testAConnectionFailureSurfacesAsAPsr18NetworkException(): void
    {
        $request = $this->request();
        $client = $this->client(new MockHandler([new ConnectException('Connection refused', $request)]));

        $this->expectException(NetworkExceptionInterface::class);

        $client->sendRequest($request);
    }

    /** Guards the Anthropic SDK transport: PSR-18 discovery still finds an HTTP client. */
    public function testPsr18DiscoveryFindsAnHttpClient(): void
    {
        self::assertInstanceOf(ClientInterface::class, Psr18ClientDiscovery::find());
    }

    private function client(MockHandler $mock): Client
    {
        return new Client(['handler' => HandlerStack::create($mock)]);
    }

    private function request(): Request
    {
        return new Request('POST', self::URI, ['Content-Type' => 'application/json'], '{"q":1}');
    }

    private function lockedGuzzleVersion(): string
    {
        $lock = $this->json('composer.lock');

        foreach (['packages', 'packages-dev'] as $section) {
            foreach ($lock[$section] ?? [] as $package) {
                if (($package['name'] ?? null) === self::PACKAGE) {
                    self::assertIsString($package['version'] ?? null, sprintf('composer.lock has no version for %s.', self::PACKAGE));

                    return ltrim($package['version'], 'v');
                }
            }
        }

        self::fail(sprintf('composer.lock does not lock %s.', self::PACKAGE));
    }

    /**
     * @return array<string, mixed>
     */
    private function json(string $relativePath): array
    {
        $decoded = json_decode($this->file($relativePath), true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($decoded);

        return $decoded;
    }

    private function file(string $relativePath): string
    {
        $path = __DIR__.'/../../'.$relativePath;
        self::assertFileExists($path);

        return (string) file_get_contents($path);
    }
}
