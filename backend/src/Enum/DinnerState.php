<?php

declare(strict_types=1);

namespace App\Enum;

/** Where tonight's dinner stands, for the whole household. */
enum DinnerState: string
{
    /** Nothing prepared today, or nothing left that can be cooked. */
    case None = 'none';
    /** A phone of the household is waiting for the model right now. */
    case Preparing = 'preparing';
    case Ready = 'ready';
    /** The last attempt failed: trying again is the household's decision, not the app's. */
    case Failed = 'failed';
    case Cooked = 'cooked';
}
