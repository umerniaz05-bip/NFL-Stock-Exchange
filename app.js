const express = require("express");
const app = express();

app.set("view engine", "hbs");
app.use(express.static("public"));

app.get("/", (req, res) => {
    res.render("home");
});

app.listen(3000, () => {
    console.log("Server running at http://localhost:3000");
});