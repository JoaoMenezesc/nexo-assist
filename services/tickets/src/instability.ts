/**
 * O PRD diz que o sistema de chamados é legado e fica indisponível por alguns segundos
 * de vez em quando. Este simulador sorteia uma queda e mantém o serviço fora do ar por
 * uma janela curta, em vez de falhar requisições soltas, que é como um legado cai de verdade.
 */
export class Instability {
  private downUntil = 0;

  constructor(
    private readonly failureRate: number,
    private readonly minDownMs = 1500,
    private readonly maxDownMs = 4000,
    private readonly random: () => number = Math.random,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Devolve quantos milissegundos faltam para voltar, ou 0 se está no ar. */
  check(): number {
    const now = this.clock();
    if (now < this.downUntil) return this.downUntil - now;
    if (this.failureRate > 0 && this.random() < this.failureRate) {
      this.downUntil = now + this.minDownMs + this.random() * (this.maxDownMs - this.minDownMs);
      return this.downUntil - now;
    }
    return 0;
  }
}
