/** The belt template, true size on one A4 page. `doc` is an empty jsPDF document. */
export function beltPDF(doc, s) {
    const W = s.BELT_W, L = s.BELT_L, x = (210 - W) / 2, y = 139 - L / 2;
    const text = (q, px, py, size = 10, bold = false, opt = {}) => {
        doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.text(q, px, py, opt);
    };
    const mid = { align: 'center' };
    doc.viewerPreferences({ PrintScaling: 'None' });
    text(`Belt ${s.filter} × ${s.paper}`, x, y - 14, 22, true);
    text('Freezer bag film', x, y - 7);
    doc.setLineWidth(0.18);
    doc.setFillColor(235); doc.rect(x, y, W, s.OVERLAP, 'FD');
    doc.rect(x, y, W, L);
    text('overlap, tape', 105, y + s.OVERLAP / 2 + 1.3, 10, false, mid);
    text(`${W} mm`, 105, y + L - 3, 10, false, mid);
    text(`${L} mm`, x + 6, y + (L + s.OVERLAP) / 2, 10, false, { angle: 90 });
    const by = y + L + 16;
    doc.line(80, by, 130, by); doc.line(80, by - 1.5, 80, by + 1.5); doc.line(130, by - 1.5, 130, by + 1.5);
    text('50 mm. If not, print at 100%.', 105, by + 6, 10, false, mid);
    return doc.output('arraybuffer');
}
