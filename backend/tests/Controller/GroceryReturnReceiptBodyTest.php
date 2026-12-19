<?php

declare(strict_types=1);

namespace App\Tests\Controller;

use App\Controller\GroceryReturnController;
use App\Entity\Household;
use App\Http\ApiPresenter;
use App\Http\RequestContext;
use App\Service\GroceryReturn\ReceiptReader;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\UnauthorizedHttpException;

/**
 * Lire un ticket coûte un appel au modèle ; décoder son corps coûte déjà de la
 * mémoire. Le corps n'est donc jugé qu'après l'authentification, et le nombre
 * de photos comme leur taille sont bornés avant tout décodage.
 */
class GroceryReturnReceiptBodyTest extends TestCase
{
    /** One character more than the base64 text of 8 MB of photo. */
    private const OVERSIZED_DATA_LENGTH = 11_000_000;

    /**
     * @param array<string, mixed>|null $body
     */
    #[DataProvider('anyBody')]
    public function testAnUnauthenticatedCallerIsRefusedWhateverTheBody(?array $body): void
    {
        $context = $this->createMock(RequestContext::class);
        $context->method('household')->willThrowException(
            new UnauthorizedHttpException('Header', 'Code du foyer manquant.'),
        );

        $refusal = $this->refusalOf($this->request($body), $context);

        self::assertInstanceOf(
            UnauthorizedHttpException::class,
            $refusal,
            sprintf(
                'receipt body judged before authentication: got %s (%s) instead of 401',
                $refusal::class,
                $refusal->getMessage(),
            ),
        );
    }

    /** @return iterable<string, array{array<string, mixed>|null}> */
    public static function anyBody(): iterable
    {
        yield 'no body at all' => [null];
        yield 'an empty list of photos' => [['images' => []]];
        yield 'one photo that is not base64' => [['images' => [self::image('***')]]];
        yield 'four photos' => [['images' => array_fill(0, 4, self::image('***'))]];
        yield 'one oversized photo' => [['images' => [self::image(str_repeat('*', self::OVERSIZED_DATA_LENGTH))]]];
    }

    public function testFourPhotosAreRefusedBeforeAnyOfThemIsDecoded(): void
    {
        $refusal = $this->authenticatedRefusalOf(['images' => array_fill(0, 4, self::image('***'))]);

        self::assertBadRequest(
            'Au plus 3 photos par ticket.',
            $refusal,
            'the number of photos must be checked before any photo is decoded',
        );
    }

    public function testAnOversizedPhotoIsRefusedBeforeItIsDecoded(): void
    {
        $refusal = $this->authenticatedRefusalOf([
            'images' => [self::image(str_repeat('*', self::OVERSIZED_DATA_LENGTH))],
        ]);

        self::assertBadRequest(
            'Une photo dépasse 8 Mo : réduisez sa taille avant de l\'envoyer.',
            $refusal,
            'the size of a photo must be bounded before it is decoded',
        );
    }

    public function testAReceiptWithoutPhotoKeepsItsMessage(): void
    {
        self::assertBadRequest(
            'Joignez au moins une photo du ticket (champ « images »).',
            $this->authenticatedRefusalOf(['images' => []]),
            'an empty list of photos keeps its message',
        );
    }

    public function testAPhotoThatIsNotBase64KeepsItsMessage(): void
    {
        self::assertBadRequest(
            'Une des photos n\'a pas pu être lue (base64 attendu). Reprenez-la.',
            $this->authenticatedRefusalOf(['images' => [self::image('***')]]),
            'a photo that is not base64 keeps its message',
        );
    }

    /** @param array<string, mixed> $body */
    private function authenticatedRefusalOf(array $body): \Throwable
    {
        $context = $this->createMock(RequestContext::class);
        $context->method('household')->willReturn(new Household('Foyer de test'));

        return $this->refusalOf($this->request($body), $context);
    }

    private function refusalOf(Request $request, RequestContext $context): \Throwable
    {
        $reader = (new \ReflectionClass(ReceiptReader::class))->newInstanceWithoutConstructor();

        try {
            (new GroceryReturnController())->receipt($request, $context, $reader, $this->createMock(ApiPresenter::class));
        } catch (\Throwable $exception) {
            return $exception;
        }

        self::fail('The receipt route must refuse this request.');
    }

    private static function assertBadRequest(string $expectedMessage, \Throwable $refusal, string $guarantee): void
    {
        $detail = sprintf('%s: got %s (%s)', $guarantee, $refusal::class, $refusal->getMessage());

        self::assertInstanceOf(BadRequestHttpException::class, $refusal, $detail);
        self::assertSame($expectedMessage, $refusal->getMessage(), $detail);
    }

    /** @param array<string, mixed>|null $body */
    private function request(?array $body): Request
    {
        return Request::create(
            '/api/grocery-returns/receipt',
            'POST',
            server: ['CONTENT_TYPE' => 'application/json'],
            content: null === $body ? '' : json_encode($body, \JSON_THROW_ON_ERROR),
        );
    }

    /** @return array{mediaType: string, data: string} */
    private static function image(string $data): array
    {
        return ['mediaType' => 'image/png', 'data' => $data];
    }
}
