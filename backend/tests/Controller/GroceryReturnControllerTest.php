<?php

declare(strict_types=1);

namespace App\Tests\Controller;

use App\Controller\GroceryReturnController;
use App\Http\ApiPresenter;
use App\Http\RequestContext;
use App\Service\GroceryReturn\ReceiptReader;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\UnauthorizedHttpException;

/**
 * Une route authentifiée refuse l'appelant avant de lire, décoder ou inspecter
 * le moindre octet de son corps : sans code de foyer, rien ne doit coûter du travail.
 */
class GroceryReturnControllerTest extends TestCase
{
    public function testReceiptRefusesAnUnauthenticatedCallerBeforeDecodingItsBody(): void
    {
        $context = $this->createMock(RequestContext::class);
        $context->method('household')->willThrowException(
            new UnauthorizedHttpException('Header', 'Code du foyer manquant.'),
        );

        // Un corps que la route décode (base64) puis rejette : s'il est jugé,
        // c'est qu'il a été lu avant l'authentification.
        $request = Request::create(
            '/api/grocery-returns/receipt',
            'POST',
            server: ['CONTENT_TYPE' => 'application/json'],
            content: json_encode(['images' => [['mediaType' => 'image/png', 'data' => '***']]], \JSON_THROW_ON_ERROR),
        );

        $reader = (new \ReflectionClass(ReceiptReader::class))->newInstanceWithoutConstructor();

        try {
            (new GroceryReturnController())->receipt($request, $context, $reader, $this->createMock(ApiPresenter::class));
            self::fail('The route must refuse an unauthenticated caller.');
        } catch (\Throwable $exception) {
            self::assertInstanceOf(
                UnauthorizedHttpException::class,
                $exception,
                sprintf(
                    'receipt body decoded before authentication: got %s (%s) instead of 401',
                    $exception::class,
                    $exception->getMessage(),
                ),
            );
        }
    }
}
