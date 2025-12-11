/* eslint-disable @typescript-eslint/no-explicit-any */
import { Inject, Injectable } from '@nestjs/common';
import { addYears } from 'date-fns';
import { existsSync, readFileSync } from 'fs';
import * as handlebars from 'handlebars';
import * as puppeteer from 'puppeteer';
import path, { join } from 'path';
import { PatientPanelModel } from 'src/domain/model/patient';
import { PersonSurveyFullModel } from 'src/domain/model/personSurvey';
import { AnswerModel } from 'src/domain/model/personSurveyAnswers';
import { IApiLogger } from '../logger/logger.interface';
import { API_LOGGER_KEY } from '../logger/logger.module';

export interface PdfOptions {
  format?: 'A4' | 'Letter' | 'Legal';
  orientation?: 'portrait' | 'landscape';
  margin?: {
    top?: string;
    right?: string;
    bottom?: string;
    left?: string;
  };
  headerTemplate?: string;
  footerTemplate?: string;
  displayHeaderFooter?: boolean;
  timeout?: number;
}

@Injectable()
export class PdfGeneratorService {
  private context = `${PdfGeneratorService.name}.`;
  private readonly TEMPLATES_DIR: string;
  private compiledTemplates: Map<string, HandlebarsTemplateDelegate> =
    new Map();
  private browser: puppeteer.Browser | null = null;

  constructor(@Inject(API_LOGGER_KEY) private readonly logger: IApiLogger) {
    this.TEMPLATES_DIR = path.resolve(__dirname, 'templates');
    this.logger.debug(
      `Templates directory resolved to: ${this.TEMPLATES_DIR}`,
      {
        context: `${this.context}constructor`,
      },
    );
  }

  /**
   * Initialize Puppeteer browser (singleton)
   */
  private async getBrowser(): Promise<puppeteer.Browser> {
    if (!this.browser || !this.browser.isConnected()) {
      this.logger.debug('Launching Puppeteer browser', {
        context: `${this.context}getBrowser`,
      });

      this.browser = await puppeteer.launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--disable-web-security',
        ],
        timeout: 30000,
      });

      this.logger.debug('Puppeteer browser launched successfully', {
        context: `${this.context}getBrowser`,
      });
    }
    return this.browser;
  }

  /**
   * Close browser instance
   */
  async closeBrowser(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.logger.debug('Puppeteer browser closed', {
        context: `${this.context}closeBrowser`,
      });
    }
  }

  /**
   * Load and compile template from file
   */
  private loadTemplate(templateName: string): HandlebarsTemplateDelegate {
    const context = `${this.context}loadTemplate`;

    if (this.compiledTemplates.has(templateName)) {
      return this.compiledTemplates.get(templateName)!;
    }

    const templatePath = join(this.TEMPLATES_DIR, `${templateName}.html`);

    if (!existsSync(templatePath)) {
      throw new Error(`Template not found: ${templatePath}`);
    }

    try {
      const templateContent = readFileSync(templatePath, 'utf8');
      const template = handlebars.compile(templateContent, {
        noEscape: true,
        strict: true,
      });

      this.compiledTemplates.set(templateName, template);
      this.logger.debug(`Template "${templateName}" successfully loaded`, {
        context,
      });
      return template;
    } catch (error) {
      this.logger.error(`Error loading template ${templateName}:`, {
        context,
        error,
      });
      throw new Error(`Cannot load template: ${templateName}`);
    }
  }

  /**
   * Render HTML from template and data
   */
  private renderTemplate(templateName: string, data: any): string {
    const context = `${this.context}renderTemplate`;
    try {
      const template = this.loadTemplate(templateName);
      return template(data);
    } catch (error) {
      this.logger.error(`Error rendering template ${templateName}:`, {
        context,
        error,
      });
      throw error;
    }
  }

  /**
   * Generate PDF from HTML template using Puppeteer
   */
  async generatePdfFromTemplate(
    templateName: string,
    data: any,
    options?: PdfOptions,
  ): Promise<Buffer> {
    const context = `${this.context}generatePdfFromTemplate`;
    let page: puppeteer.Page | null = null;

    try {
      const html = this.renderTemplate(templateName, data);
      const browser = await this.getBrowser();

      page = await browser.newPage();

      // Set page content
      await page.setContent(html, {
        waitUntil: 'networkidle0',
        timeout: options?.timeout || 30000,
      });

      // Configure PDF options
      const pdfOptions: puppeteer.PDFOptions = {
        format: options?.format || 'A4',
        landscape: options?.orientation === 'landscape',
        printBackground: true,
        margin: {
          top: options?.margin?.top || '20mm',
          right: options?.margin?.right || '15mm',
          bottom: options?.margin?.bottom || '20mm',
          left: options?.margin?.left || '15mm',
        },
        displayHeaderFooter: options?.displayHeaderFooter || false,
        headerTemplate: options?.headerTemplate || '',
        footerTemplate: options?.footerTemplate || '',
        timeout: options?.timeout || 30000,
      };

      // Generate PDF
      const pdfData = await page.pdf(pdfOptions);

      let pdfBuffer: Buffer;
      if (pdfData instanceof Buffer) {
        pdfBuffer = pdfData;
      } else if (pdfData instanceof Uint8Array) {
        // Convertir Uint8Array a Buffer
        pdfBuffer = Buffer.from(pdfData);
      } else {
        // Fallback: convertir a Buffer de cualquier manera
        pdfBuffer = Buffer.from(pdfData as any);
      }

      this.logger.debug(
        `PDF generated successfully (${pdfBuffer.length} bytes)`,
        { context },
      );
      return pdfBuffer;
    } catch (error) {
      this.logger.error(`Error in generatePdfFromTemplate: ${error.message}`, {
        context,
        error: error.stack,
      });
      throw error;
    } finally {
      if (page && !page.isClosed()) {
        await page.close();
      }
    }
  }

  /**
   * Generate medical test PDF
   */
  async generarPdfTestMedico(
    personSurvey: PersonSurveyFullModel,
    answeredQuestions: AnswerModel[],
    patient: PatientPanelModel | null = null,
  ): Promise<Buffer> {
    const context = `${this.context}generarPdfTestMedico`;
    try {
      // Prepare data for template
      const pdfData = {
        test: {
          name: personSurvey.surveyName,
          description: personSurvey.surveyDescription,
        },
        personSurvey: this.formatPersonSurveyData(personSurvey),
        answeredQuestions: this.formatAnsweredQuestions(answeredQuestions),
        medic: this.formatMedicData(patient),
        dates: this.formatDates(personSurvey),
      };

      this.logger.debug(`Generating PDF for test: ${personSurvey.surveyName}`, {
        context,
      });

      // Convert Handlebars footer to Puppeteer footer template
      const footerTemplate = `
        <div style="text-align: center; font-size: 8pt; color: #666; padding-top: 10px; border-top: 1px solid #ddd; width: 100%;">
          Page <span class="pageNumber"></span> of <span class="totalPages"></span> | Confidential Document
        </div>
      `;

      // Generate PDF using "test-medico" template
      const pdfBuffer = await this.generatePdfFromTemplate(
        'test-medico',
        pdfData,
        {
          format: 'A4',
          margin: {
            top: '20mm',
            right: '15mm',
            bottom: '20mm',
            left: '15mm',
          },
          displayHeaderFooter: true,
          footerTemplate: footerTemplate,
        },
      );

      return pdfBuffer;
    } catch (error) {
      this.logger.error(`Error generating medical PDF: ${error.message}`, {
        context,
        error: error.stack,
      });
      throw new Error(`Failed to generate PDF: ${error.message}`);
    }
  }

  /**
   * Helper methods for data formatting
   */
  private formatPersonSurveyData(personSurvey: PersonSurveyFullModel): any {
    return {
      ...personSurvey,
      fullName: personSurvey.fullName || 'Not specified',
      ci: personSurvey.ci || 'Not specified',
      age: personSurvey.age || 'Not specified',
      dateOfBirth: personSurvey.dateOfBirth
        ? new Date(personSurvey.dateOfBirth).toLocaleDateString('es-ES', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          })
        : 'Not specified',
      totalScore: personSurvey.totalScore || 0,
      estimatedRisk: personSurvey.estimatedRisk || 'Not determined',
      estimatedRiskPercent: personSurvey.estimatedRiskPercent || 0,
      estimatedRiskDescription: personSurvey.estimatedRiskDescription || '',
    };
  }

  private formatAnsweredQuestions(answeredQuestions: AnswerModel[]): any[] {
    return answeredQuestions.map((aq, index) => ({
      ...aq,
      questionOrder: index + 1,
      answer: aq.answer || 'No answer',
      educationalTip: aq.educationalTip || '',
    }));
  }

  private formatMedicData(patient: PatientPanelModel | null): any {
    return {
      fullName: patient?.medicFullName || null,
      medicalSpecialty: patient?.medicalSpecialtyName || null,
    };
  }

  private formatDates(personSurvey: PersonSurveyFullModel): any {
    const completionDate = personSurvey.updatedAt
      ? new Date(personSurvey.updatedAt)
      : new Date();

    return {
      completionDate: completionDate.toLocaleDateString('es-ES', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }),
      generationDate: new Date().toLocaleDateString('es-ES', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      canRepeatDate: personSurvey.updatedAt
        ? new Date(addYears(personSurvey.updatedAt, 1)).toLocaleDateString(
            'es-ES',
            {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
            },
          )
        : '',
    };
  }

  /**
   * Generate and save PDF to disk
   */
  async generateAndSavePdf(
    templateName: string,
    data: any,
    outputPath: string,
    options?: PdfOptions,
  ): Promise<string> {
    const context = `${this.context}generateAndSavePdf`;
    const pdfBuffer = await this.generatePdfFromTemplate(
      templateName,
      data,
      options,
    );

    const fs = await import('fs/promises');
    await fs.writeFile(outputPath, pdfBuffer);

    this.logger.debug(`PDF saved to: ${outputPath}`, { context });
    return outputPath;
  }

  /**
   * Clear template cache
   */
  clearTemplateCache(templateName?: string): void {
    if (templateName) {
      this.compiledTemplates.delete(templateName);
      this.logger.debug(`Template "${templateName}" removed from cache`, {
        context: `${this.context}clearTemplateCache`,
      });
    } else {
      this.compiledTemplates.clear();
      this.logger.debug('All templates removed from cache', {
        context: `${this.context}clearTemplateCache`,
      });
    }
  }

  /**
   * Cleanup on module destruction
   */
  async onModuleDestroy(): Promise<void> {
    await this.closeBrowser();
  }
}
