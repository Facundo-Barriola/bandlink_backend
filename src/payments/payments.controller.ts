import {
    Body,
    Controller,
    Delete,
    Get,
    Headers,
    Param,
    Post,
    Query,
    Req,
    Res,
    UnauthorizedException,
    UseGuards,
} from '@nestjs/common';
import type { Request, Response as ExpressResponse } from 'express';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { PaymentsService } from './payments.service';
import {CreateRefundDTO} from "./dto/create-refund.dto";
import { MpAccountsService } from './mp-accounts.service';

@Controller('payments')
export class PaymentsController {
    constructor(
        private readonly paymentsService: PaymentsService,
        private readonly mpAccounts: MpAccountsService,
    ) { }

    // ── Marketplace: cuenta de Mercado Pago de la sala (OAuth) ─────────────

    /** Link para que el dueño de la sala autorice a BandLink en Mercado Pago. */
    @Get('mp/connect-url')
    @UseGuards(JwtAuthGuard)
    getMpConnectUrl(@Req() req: Request & { user: any }) {
        return this.mpAccounts.getConnectUrl(req.user.userId);
    }

    /** Redirect URI configurada en la app de Mercado Pago (pública: el usuario sale del front). */
    @Get('mp/oauth/callback')
    async mpOAuthCallback(
        @Query('code') code: string,
        @Query('state') state: string,
        @Query('error') error: string | undefined,
        @Res() res: ExpressResponse,
    ) {
        const front = (process.env.FRONTEND_URL ?? 'http://localhost:3000').replace(/\/$/, '');
        if (error) {
            return res.redirect(`${front}/configuracion?mp=error&reason=${encodeURIComponent(error)}`);
        }
        try {
            await this.mpAccounts.handleOAuthCallback(code, state);
            return res.redirect(`${front}/configuracion?mp=ok`);
        } catch (e) {
            const reason = e instanceof Error ? e.message : 'error';
            return res.redirect(`${front}/configuracion?mp=error&reason=${encodeURIComponent(reason)}`);
        }
    }

    @Get('mp/status')
    @UseGuards(JwtAuthGuard)
    getMpStatus(@Req() req: Request & { user: any }) {
        return this.mpAccounts.getStatus(req.user.userId);
    }

    @Delete('mp/connection')
    @UseGuards(JwtAuthGuard)
    disconnectMp(@Req() req: Request & { user: any }) {
        return this.mpAccounts.disconnect(req.user.userId);
    }

    /** Si la sala acepta pago online (para mostrar u ocultar el botón de pagar). */
    @Get('studios/:studioId/online-payments')
    @UseGuards(JwtAuthGuard)
    getStudioOnlinePayments(@Param('studioId') studioId: string) {
        return this.mpAccounts.isStudioOnlinePaymentEnabled(studioId);
    }

    @Post('bookings/:bookingId/checkout-pro')
    @UseGuards(JwtAuthGuard)
    createCheckoutProPreference(
        @Req() req: Request & { user: any },
        @Param('bookingId') bookingId: string,
    ) {
        return this.paymentsService.createCheckoutProPreference(
            req.user.userId,
            bookingId,
        );
    }

    @Get('bookings/:bookingId/latest')
    @UseGuards(JwtAuthGuard)
    getLatestBookingPayment(
        @Req() req: Request & { user: any },
        @Param('bookingId') bookingId: string,
    ) {
        return this.paymentsService.getLatestBookingPayment(
            req.user.userId,
            bookingId,
        );
    }

    @Get('bookings/:bookingId/status')
    @UseGuards(JwtAuthGuard)
    getBookingPaymentStatus(
        @Req() req: Request & { user: any },
        @Param('bookingId') bookingId: string,
    ) {
        return this.paymentsService.getBookingPaymentStatus(
            req.user.userId,
            bookingId,
        );
    }

    @Get('bookings/:bookingId/receipt')
    @UseGuards(JwtAuthGuard)
    downloadBookingReceipt(
        @Req() req: Request & { user: any },
        @Param('bookingId') bookingId: string,
        @Res() res: ExpressResponse,
    ) {
        return this.paymentsService.downloadBookingReceipt(
            req.user.userId,
            bookingId,
            res,
        );
    }

    @Post('bookings/:bookingId/refund')
    @UseGuards(JwtAuthGuard)
    refundBookingPayment(
        @Req() req: Request & { user: any },
        @Param('bookingId') bookingId: string,
        @Body() dto: CreateRefundDTO,
        
    ) {
        return this.paymentsService.refundBookingPayment(
            req.user.userId,
            bookingId,
            dto,
        );
    }

    @Post('webhooks/mercadopago')
    receiveMercadoPagoWebhook(
        @Query() query: Record<string, any>,
        @Body() body: Record<string, any>,
        @Headers('x-signature') signature?: string,
        @Headers('x-request-id') requestId?: string,
    ) {
        if (!this.paymentsService.isWebhookSignatureValid(signature, requestId, query?.['data.id'])) {
            throw new UnauthorizedException('Firma del webhook inválida');
        }
        return this.paymentsService.processMercadoPagoWebhook(query, body);
    }
}