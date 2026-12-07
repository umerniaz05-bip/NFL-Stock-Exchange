
const chartElement = document.getElementById("weeklyChart");
const dataElement = document.getElementById("weekly-data");

if (chartElement && dataElement) {
    const weeklyData = JSON.parse(dataElement.textContent);

    new Chart(chartElement, {
        type: "line",
        data: {
            labels: weeklyData.map(week => week.label),
            datasets: [{
                // Reused by the player page: <canvas data-label="Stock Price">
                label: chartElement.dataset.label || "Portfolio Value",
                data: weeklyData.map(week => week.value),
                borderColor: "#4ade80",
                backgroundColor: "rgba(74, 222, 128, 0.1)",
                borderWidth: 3,
                pointRadius: 6,
                pointHoverRadius: 8,
                tension: 0.3,
                fill: true
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    labels: {
                        color: "#ffffff"
                    }
                }
            },
            scales: {
                x: {
                    ticks: { color: "#94a3b8" }
                },
                y: {
                    ticks: {
                        color: "#94a3b8",
                        callback: value => "$" + value.toLocaleString()
                    }
                }
            }
        }
    });
}
